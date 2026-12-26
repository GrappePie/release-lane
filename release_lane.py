"""Deterministic policy engine. Inputs are supplied evidence, not signed attestations."""
import argparse
import json
import re
import sys
from datetime import datetime, timezone
import integrations
from pathlib import Path

ROOT = Path(__file__).resolve().parent
POLICY = {"catalog-api": ("unit", "integration"), "billing-worker": ("unit", "contract")}
FIXTURES = {"catalog-ready": "catalog-ready.json", "billing-blocked": "billing-blocked.json"}
MAX_BYTES = 64 * 1024

def load(path, limit=MAX_BYTES):
    with Path(path).open("rb") as f:
        raw = f.read(limit + 1)
    if len(raw) > limit:
        raise ValueError(f"Input exceeds {limit // 1024} KiB")
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate JSON key")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique)

def fixture(name):
    if name not in FIXTURES:
        raise ValueError("Unknown fixture ID")
    return load(ROOT / "fixtures" / FIXTURES[name])

def policy_config(path):
    raw = load(path)
    if not isinstance(raw, dict) or set(raw) - {"version", "services", "coverage"}:
        raise ValueError("Policy must contain version and services")
    version, services = raw.get("version"), raw.get("services")
    token = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}")
    if not isinstance(version, str) or not token.fullmatch(version):
        raise ValueError("Invalid policy version")
    if not isinstance(services, dict) or not 1 <= len(services) <= 100:
        raise ValueError("Policy must contain 1–100 services")
    for name, checks in services.items():
        if not token.fullmatch(name) or not isinstance(checks, list) or not 1 <= len(checks) <= 32:
            raise ValueError("Invalid service policy")
        if not all(isinstance(item, str) and token.fullmatch(item) for item in checks):
            raise ValueError("Invalid check name in policy")
        if len(set(checks)) != len(checks):
            raise ValueError("Duplicate check name in policy")
    limits = raw.get("coverage", {})
    if not isinstance(limits, dict) or any(k not in ("minimum", "max_drop") or
            type(v) not in (int, float) or not 0 <= v <= 100 for k, v in limits.items()):
        raise ValueError("Coverage limits must be percentages from 0 to 100")
    return version, services, limits


def load_policy(path):
    return policy_config(path)[:2]


def line_coverage(path):
    doc = load(path, 16 * 1024 * 1024)
    if "totals" in doc:
        total = doc["totals"]["num_statements"]
        covered = doc["totals"]["covered_lines"]
    else:
        lines = doc["total"]["lines"]
        total, covered = lines["total"], lines["covered"]
    if type(total) is not int or type(covered) is not int or not 0 <= covered <= total or not total:
        raise ValueError("Invalid coverage line counts")
    return 100 * covered / total


# Published by build_pages.py so browser and CLI use identical guidance.
GUIDANCE = {
    "coverage": "Supply valid line coverage for this candidate.",
    "baseline": "Supply baseline line coverage for comparison.",
    "low": "Line coverage is below the policy minimum.",
    "drop": "Coverage fell by more than the allowed percentage points.",
    "missing": "No result. Supply a passing test result for this candidate.",
    "duplicate": "Multiple results found. Supply exactly one result for this test.",
    "failed": "Test did not pass. Resolve the failure and rerun it.",
    "service": "Service mismatch. Collect evidence for the selected service.",
    "commit": "Commit mismatch. Rerun this check on the candidate commit.",
    "artifact": "Artifact mismatch. Repeat this check against the candidate digest.",
    "plan": "Missing canary plan. Supply one for this candidate.",
    "percent": "Set canary traffic to an integer from 1% to 25%.",
    "rollback": "Missing rollback plan. Record a rehearsal for this candidate.",
    "digest": "Provide a valid SHA-256 digest for the previous artifact.",
    "same": "The rollback target is the candidate itself. Choose the previous artifact.",
    "rehearsal": "No successful rollback rehearsal. Test the previous artifact and record the result.",
}


def check(data, policy=None, version="1", limits=None):
    """Return an ordered, JSON-ready result. Unknown or ambiguous evidence fails closed."""
    if not isinstance(data, dict):
        raise ValueError("Evidence must be a JSON object")
    policy = POLICY if policy is None else policy
    service = data.get("service")
    commit = data.get("commit")
    artifact = data.get("artifact")
    if not isinstance(service, str) or service not in policy:
        raise ValueError("Unknown service")
    if not isinstance(commit, str) or not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Commit must be a 40-character lowercase hexadecimal SHA")
    if not isinstance(artifact, str) or not re.fullmatch("sha256:[0-9a-f]{64}", artifact):
        raise ValueError("Artifact must be an immutable sha256 digest")
    results = []
    def add(code, reason, evidence=None):
        results.append({"code": code, "passed": reason is None,
                        "next_step": GUIDANCE.get(reason), "reason": reason})
        if reason == "commit" and isinstance(evidence, dict):
            observed = evidence.get("commit")
            if isinstance(observed, str) and re.fullmatch("[0-9a-f]{40}", observed):
                results[-1]["observed_commit"] = observed

    def mismatch(record, missing):
        if not isinstance(record, dict):
            return missing
        return next((k for k in ("service", "commit", "artifact")
                     if record.get(k) != data[k]), None)

    checks = data.get("checks")
    if not isinstance(checks, list) or len(checks) > 64 or not all(isinstance(c, dict) for c in checks):
        raise ValueError("Checks must be a list of at most 64 objects")
    for kind in policy[service]:
        matching = [c for c in checks if c.get("name") == kind]
        if len(matching) != 1:
            reason = "duplicate" if matching else "missing"
        else:
            reason = mismatch(matching[0], "missing")
            if not reason and matching[0].get("status") != "passed":
                reason = "failed"
        add("ci." + kind, reason, matching[0] if len(matching) == 1 else None)

    rollout = data.get("rollout")
    reason = mismatch(rollout, "plan")
    if not reason:
        percent = rollout.get("canary_percent")
        if type(percent) is not int or not 1 <= percent <= 25:
            reason = "percent"
    add("release.canary", reason, rollout)

    rollback = data.get("rollback")
    reason = mismatch(rollback, "rollback")
    if not reason:
        previous = rollback.get("previous_artifact")
        if not isinstance(previous, str) or not re.fullmatch("sha256:[0-9a-f]{64}", previous):
            reason = "digest"
        elif previous == artifact:
            reason = "same"
        elif rollback.get("rehearsed") is not True:
            reason = "rehearsal"
    add("release.rollback", reason, rollback)
    limits = limits or {}
    metrics = {}
    if limits or "coverage" in data:
        evidence = data.get("coverage")
        issue = mismatch(evidence, "coverage")
        def percent_value(key):
            value = evidence.get(key) if isinstance(evidence, dict) else None
            return value if type(value) in (int, float) and 0 <= value <= 100 else None
        current, base = percent_value("percent"), percent_value("baseline")
        if current is None and not issue:
            issue = "coverage"
        if issue or not limits:
            add("coverage.input", issue, evidence)
        if not issue:
            metrics["coverage"] = {"percent": current, "baseline": base, "limits": limits}
        if "minimum" in limits:
            add("coverage.minimum", issue or ("low" if current < limits["minimum"] else None))
        if "max_drop" in limits:
            add("coverage.regression", issue or ("baseline" if base is None else
                "drop" if base - current > limits["max_drop"] + 1e-9 else None))
    return {**metrics, "policy_version": version, "service": service, "commit": commit, "artifact": artifact,
            "decision": "ready" if all(c["passed"] for c in results) else "blocked", "checks": results}

def markdown(report):
    """Render the same review for a human reader without changing the exit code."""
    rows = [
        "# Release Lane · " + report["decision"], "",
        "    Policy " + report["policy_version"], "    " + report["service"],
        "    " + report["commit"], "    " + report["artifact"], ""
    ]
    if "coverage" in report:
        cov = report["coverage"]
        rows.append(f"    Line coverage {cov['percent']:.2f}%")
        if cov["baseline"] is not None:
            rows.append(f"    Change {cov['percent'] - cov['baseline']:+.2f} pp")
    if "github" in report:
        gh = report["github"]
        rows.append(f"    Actions {gh['repo']} run {gh['run']} {gh['conclusion']}")
    if "kubernetes" in report:
        dep = report["kubernetes"]
        rows.append(f"    Deployment {dep['deployment']} {dep['state']} {dep['available']}/{dep['desired']}")
    for item in report["checks"]:
        status = "PASS" if item["passed"] else "FAIL"
        fix = " — " + item["next_step"] if item["next_step"] else ""
        rows.append(f"    {status} {item['code']}{fix}")
    return "\n".join([*rows, "", "Consistency review only. Does not authorize deployment."])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--fixture", choices=FIXTURES)
    source.add_argument("--input", type=Path)
    parser.add_argument("--policy", type=Path, help="A reviewed JSON policy for --input")
    parser.add_argument("--format", choices=("json", "markdown"), default="json",
                        help="Report output format (default: json)")
    parser.add_argument("--coverage", type=Path, help="coverage.py JSON or Istanbul coverage-summary.json")
    parser.add_argument("--baseline", type=Path, help="Previous coverage file, same scope")
    parser.add_argument("--history", type=Path, help="Append a dated JSON report to this directory")
    parser.add_argument("--github", metavar="OWNER/REPO")
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--run", type=int, help="Completed Actions run ID")
    choice.add_argument("--workflow", help="Latest completed push for a workflow file")
    parser.add_argument("--require-job", action="append", default=[])
    parser.add_argument("--deployment")
    parser.add_argument("--namespace", default="default")
    parser.add_argument("--context")
    parser.add_argument("--container")
    parser.add_argument("--verify-live", action="store_true", help="Require available replicas and matching image digest")
    parser.add_argument("--notify", action="append", choices=["slack","discord"], default=[])
    parser.add_argument("--send", action="store_true", help="Deliver selected notifications instead of previewing")
    args = parser.parse_args(argv)
    if bool(args.github) != bool(args.workflow or args.run) or (args.require_job and not args.github):
        parser.error("Use --github with --run or --workflow")
    if len(args.require_job) > 20 or any(not re.fullmatch(r"[A-Za-z0-9 ._()/:-]{1,100}", j) for j in args.require_job):
        parser.error("Supply up to 20 simple job names")
    if (args.deployment or args.context or args.container or args.verify_live) and not all(
            [args.deployment, args.container, args.context]):
        parser.error("Use --context, --deployment and --container together")
    if args.send and (not args.notify or args.fixture):
        parser.error("--send requires --notify and non-fixture input")
    if args.baseline and not args.coverage:
        parser.error("--baseline requires --coverage")
    if args.fixture and (args.github or args.deployment):
        parser.error("Live integrations require --input")
    if args.policy and args.fixture:
        parser.error("--policy requires --input")
    try:
        version, policy, limits = policy_config(args.policy) if args.policy else ("1", POLICY, {})
        data = fixture(args.fixture) if args.fixture else load(args.input)
        if args.coverage:
            if "coverage" in data:
                raise ValueError("Use inline coverage or --coverage, not both")
            data["coverage"] = {key: data[key] for key in ("service", "commit", "artifact")}
            data["coverage"]["percent"] = line_coverage(args.coverage)
            if args.baseline:
                data["coverage"]["baseline"] = line_coverage(args.baseline)
        result = check(data, policy, version, limits)
        integrations.observe(result, args)
        if args.history or args.github or args.deployment:
            result["reviewed_at"] = datetime.now(timezone.utc).isoformat()
        if data.get("synthetic") is True or (args.fixture and (args.history or args.notify)):
            result["synthetic"] = True
        if args.send and result.get("synthetic"):
            raise ValueError("Delivery is disabled for marked synthetic data")
        if len(json.dumps(result).encode()) > MAX_BYTES:
            raise ValueError("Report exceeds export limit")
        if args.history:
            integrations.archive(result, args.history)
    except (OSError, ValueError, RecursionError, KeyError, TypeError) as exc:
        print(f"Invalid evidence or integration: {exc}", file=sys.stderr)
        return 2
    delivery_error = False
    for target in dict.fromkeys(args.notify):
        try:
            preview = integrations.notify(result, target, args.send)
            if preview:
                print(target, json.dumps(preview), file=sys.stderr)
        except ValueError as exc:
            delivery_error = True
            print(exc, file=sys.stderr)
    if args.format == "markdown":
        print(markdown(result))
    else:
        print(json.dumps(result, indent=2, ensure_ascii=True, sort_keys=True))
    if delivery_error:
        return 2
    return 0 if result["decision"] == "ready" else 1

if __name__ == "__main__":
    sys.exit(main())
