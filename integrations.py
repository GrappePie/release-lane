"""Read-only operational observations and opt-in outbound notifications."""
import json
import os
import re
import subprocess
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def fetch(command):
    try:
        proc = subprocess.run(command, capture_output=True, timeout=30, check=True)
        return json.loads(proc.stdout)
    except (OSError, subprocess.SubprocessError, ValueError):
        raise ValueError(f"{command[0]} read failed. Check installation, permissions and selection.") from None


def github(repo, run_id, workflow=None):
    if not re.fullmatch(r"[\w-]+/[\w.-]+", repo, re.ASCII) or repo.split("/")[1] in (".", ".."):
        raise ValueError("Use --github OWNER/REPO")
    def api(path):
        return fetch(["gh", "api", "--hostname", "github.com", f"repos/{repo}/actions/{path}"])
    if workflow:
        if not re.fullmatch(r"[\w-][\w.-]*\.ya?ml", workflow, re.ASCII):
            raise ValueError("Use a workflow file name")
        runs = api(f"workflows/{workflow}/runs?status=completed&event=push&per_page=1")["workflow_runs"]
        if not runs:
            raise ValueError("No completed push run for workflow")
        run_id = runs[0]["id"]
    if not run_id or run_id < 1:
        raise ValueError("Supply a positive Actions run ID or workflow")
    run = api(f"runs/{run_id}")
    if run["status"] != "completed" or run["repository"]["full_name"].lower() != repo.lower():
        raise ValueError("Expected a completed run for the selected repository")
    jobs = []
    for page in range(1, 11):
        result = api(f"runs/{run_id}/attempts/{run['run_attempt']}/jobs?per_page=100&page={page}")
        jobs.extend(result["jobs"])
        if len(jobs) >= result["total_count"]:
            break
    if not jobs or len(jobs) != result["total_count"]:
        raise ValueError("Incomplete job list")
    return {"repo": repo, "run": run_id, "workflow": run["name"], "attempt": run["run_attempt"],
            "commit": run["head_sha"], "conclusion": run["conclusion"], "updated": run["updated_at"],
            "jobs": [{"name": j["name"], "result": j["conclusion"]} for j in jobs]}


def deployment(context, namespace, name, container):
    if not context or context.startswith("-") or not all(
        re.fullmatch(r"[a-z0-9][a-z0-9.-]*", x) for x in (namespace, name, container)
    ):
        raise ValueError("Specify a trusted context, namespace, deployment and container")
    obj = fetch(["kubectl", "--context", context, "--namespace", namespace, "get",
                 "deployment", name, "--request-timeout=15s", "-o", "json"])
    spec, status = obj["spec"], obj.get("status", {})
    images = [c["image"] for c in spec["template"]["spec"]["containers"] if c["name"] == container]
    if len(images) != 1:
        raise ValueError("Select a container in this deployment")
    count = spec.get("replicas", 1)
    current = status.get("observedGeneration", 0) >= obj["metadata"]["generation"]
    complete = current and count > 0 and all(status.get(k, 0) == count for k in
        ("replicas", "updatedReplicas", "availableReplicas", "readyReplicas"))
    stalled = any(c.get("reason") == "ProgressDeadlineExceeded" and c.get("status") == "False"
                  for c in status.get("conditions", []))
    state = ("paused" if spec.get("paused") else "scaled-down" if not count else
             "stalled" if stalled else "available" if complete else "progressing")
    return {"namespace": namespace, "deployment": name, "container": container, "state": state,
            "desired": count, "available": status.get("availableReplicas", 0),
            "updated": status.get("updatedReplicas", 0), "image": images[0]}


def observe(report, args):
    def gate(code, ok, fix):
        report["checks"].append({"code": code, "passed": ok, "reason": None if ok else "observation",
                                 "next_step": None if ok else fix})
        if not ok:
            report["decision"] = "blocked"

    if args.github:
        run = github(args.github, args.run, args.workflow)
        report["github"] = run
        gate("actions.commit", run["commit"] == report["commit"], "Choose a run for this commit.")
        gate("actions.workflow", run["conclusion"] == "success", "Resolve the workflow failure.")
        for index, job in enumerate(args.require_job):
            matches = [j["result"] for j in run["jobs"] if j["name"] == job]
            gate(f"actions.job.{index+1}", matches == ["success"],
                 "Require exactly one successful job named " + job)
        report["github"]["required"] = args.require_job
        # Keep the exported report within the browser's bounded import size.
        run["job_count"] = len(run["jobs"])
        run["jobs"] = run["jobs"][:30]
    if args.deployment:
        dep = deployment(args.context, args.namespace, args.deployment, args.container)
        report["kubernetes"] = dep
        dep["matches"] = dep["image"].endswith("@" + report["artifact"])
        if args.verify_live:
            gate("k8s.available", dep["state"] == "available", "Confirm all target replicas are available.")
            gate("k8s.image", dep["matches"], "Verify the deployed image digest against the candidate.")


def archive(report, directory):
    folder = Path(directory)
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    path = folder / f"{stamp}-{report['commit'][:12]}.json"
    with path.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, ensure_ascii=False)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def notify(report, target, send=False):
    failures = [c["code"] for c in report["checks"] if not c["passed"]]
    text = f"Release Lane · {report['service']} · {report['decision'].upper()} · {report['commit'][:12]}"
    if failures:
        text += " · " + ", ".join(failures[:8])
    if report.get("synthetic"):
        text = "[SAMPLE] " + text
    payload = ({"text": text, "mrkdwn": False} if target == "slack"
               else {"content": text, "allowed_mentions": {"parse": []}})
    if not send:
        return payload
    url = os.environ.get(target.upper() + "_WEBHOOK_URL", "")
    pattern = (r"https://hooks\.slack\.com/services/[\w-]+/[\w-]+/[\w-]+" if target == "slack"
               else r"https://discord\.com/api/webhooks/[0-9]+/[\w.-]+")
    if not re.fullmatch(pattern, url, re.ASCII):
        raise ValueError(f"Missing or invalid {target} webhook URL")
    try:
        request = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                         headers={"Content-Type":"application/json"})
        with urllib.request.build_opener(NoRedirect).open(request, timeout=10) as response:
            if not 200 <= response.status < 300:
                raise ValueError("Delivery rejected")
    except Exception:
        raise ValueError(f"{target} delivery failed. Check webhook and rate limits.") from None
