"""Build static Pages assets with original policy-generated example reports."""
import json
from hashlib import sha256
import os
import re
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from release_lane import FIXTURES, GUIDANCE, POLICY, check, fixture

def sample_history():
    """Six deliberately synthetic revisions for the history walkthrough."""
    rows = []
    for index, value in enumerate([81, 84, 79, 86, 89, 82], start=1):
        data = fixture("catalog-ready")
        commit = sha256(f"orders-revision-{index}".encode()).hexdigest()[:40]
        digest = sha256(f"orders-build-{index}".encode()).hexdigest()
        identity = {"service": "orders", "commit": commit, "artifact": "sha256:" + digest}
        for item in [data, *data["checks"], data["rollback"], data["rollout"]]:
            item.update(identity)
        data["checks"][0]["status"] = "failed" if index == 3 else "passed"
        data["coverage"] = {**identity, "percent": value, "baseline": 85}
        report = check(data, {"orders": ["unit", "integration"]}, "example-1",
                       {"minimum": 80, "max_drop": 2})
        rows.append({**report, "synthetic": True, "reviewed_at": f"2025-06-0{index}T12:00:00Z"})
    return rows


def main():
    dest = ROOT / "site-dist"
    shutil.copytree(ROOT / "site", dest, dirs_exist_ok=True)
    reports = {key: check(fixture(key)) for key in FIXTURES}
    config = {"history": sample_history(), "fixtures": {k: fixture(k) for k in FIXTURES}, "guidance": GUIDANCE,
              "policy": {"version": "1", "services": POLICY}}
    payload = json.dumps(reports, sort_keys=True, ensure_ascii=True)
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    if not re.fullmatch(r"[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+", repository):
        repository = ""
    (dest / "reports.js").write_text(
        "window.LANE_CONFIG = " + json.dumps(config) + ";\n"
        "window.RELEASE_LANE_REPORTS = " + payload + ";\n"
        "window.RELEASE_LANE_REPOSITORY = " + json.dumps(repository) + ";\n",
        encoding="utf-8")
    (dest / ".nojekyll").touch()
    print(f"Built {len(reports)} reports to {dest.name}/")

if __name__ == "__main__":
    main()
