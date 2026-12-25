"""Deterministic policy engine. Inputs are supplied evidence, not signed attestations."""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
POLICY = {"catalog-api": ("unit", "integration"), "billing-worker": ("unit", "contract")}
FIXTURES = {"catalog-ready": "catalog-ready.json", "billing-blocked": "billing-blocked.json"}
MAX_BYTES = 64 * 1024

def load(path):
    with Path(path).open("rb") as f:
        raw = f.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Evidence exceeds 64 KiB")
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

def load_policy(path):
    raw = load(path)
    if not isinstance(raw, dict) or set(raw) != {"version", "services"}:
        raise ValueError("Policy must contain version and services")
    version, services = raw["version"], raw["services"]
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
    return version, services


def check(data, policy=None, version="1"):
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
    def add(code, ok, fix):
        results.append({"code": code, "passed": ok, "next_step": None if ok else fix})
    def bound(value):
        return isinstance(value, dict) and all(value.get(k) == v for k, v in
                   (("service", service), ("commit", commit), ("artifact", artifact)))
    checks = data.get("checks")
    if not isinstance(checks, list) or len(checks) > 64 or not all(isinstance(c, dict) for c in checks):
        raise ValueError("Checks must be a list of at most 64 objects")
    for kind in policy[service]:
        matching = [c for c in checks if c.get("name") == kind]
        add(f"ci.{kind}", len(matching) == 1 and bound(matching[0]) and
            matching[0].get("status") == "passed",
            f"Provide one passing {kind} result for this service, commit and artifact.")
    rollout = data.get("rollout")
    percent = rollout.get("canary_percent") if isinstance(rollout, dict) else None
    add("release.canary", bound(rollout) and type(percent) is int and 1 <= percent <= 25,
        "Record a 1–25% canary plan tied to this candidate.")
    rollback = data.get("rollback")
    previous = rollback.get("previous_artifact") if isinstance(rollback, dict) else None
    add("release.rollback", bound(rollback) and isinstance(previous, str) and
        re.fullmatch("sha256:[0-9a-f]{64}", previous) is not None and previous != artifact and
        rollback.get("rehearsed") is True,
        "Record a successful rollback rehearsal to a different immutable artifact.")
    return {"policy_version": version, "service": service, "commit": commit, "artifact": artifact,
            "decision": "ready" if all(c["passed"] for c in results) else "blocked", "checks": results}

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--fixture", choices=FIXTURES)
    source.add_argument("--input", type=Path)
    parser.add_argument("--policy", type=Path, help="A reviewed JSON policy for --input")
    args = parser.parse_args(argv)
    if args.policy and args.fixture:
        parser.error("--policy requires --input")
    try:
        version, policy = load_policy(args.policy) if args.policy else ("1", POLICY)
        result = check(fixture(args.fixture) if args.fixture else load(args.input), policy, version)
    except (OSError, ValueError, RecursionError) as exc:
        print(f"Invalid evidence: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2, ensure_ascii=True, sort_keys=True))
    return 0 if result["decision"] == "ready" else 1

if __name__ == "__main__":
    sys.exit(main())
