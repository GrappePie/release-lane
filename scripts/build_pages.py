"""Build static Pages assets with original policy-generated example reports."""
import json
import os
import re
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from release_lane import FIXTURES, check, fixture

def main():
    dest = ROOT / "site-dist"
    shutil.copytree(ROOT / "site", dest, dirs_exist_ok=True)
    reports = {key: check(fixture(key)) for key in FIXTURES}
    payload = json.dumps(reports, sort_keys=True, ensure_ascii=True)
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    if not re.fullmatch(r"[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+", repository):
        repository = ""
    (dest / "reports.js").write_text(
        "window.RELEASE_LANE_REPORTS = " + payload + ";\n"
        "window.RELEASE_LANE_REPOSITORY = " + json.dumps(repository) + ";\n",
        encoding="utf-8")
    (dest / ".nojekyll").touch()
    print(f"Built {len(reports)} reports to {dest.name}/")

if __name__ == "__main__":
    main()
