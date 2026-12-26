"""Collect completed job results without checking out or running upstream code."""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from integrations import github


def main():
    result = github(os.environ["GITHUB_REPOSITORY"], int(os.environ["UPSTREAM_ID"]))
    Path("actions.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    rows = ["# Release Lane · Actions observation", "",
            f"    Run {result['run']} · {result['conclusion']}",
            f"    Commit {result['commit']}"]
    for job in result["jobs"]:
        name = " ".join(job["name"].splitlines())[:150]
        rows.append(f"    {job['result']}  {name}")
    rows.extend(["", "This observation alone does not establish artifact identity or readiness."])
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as stream:
        stream.write("\n".join(rows) + "\n")


if __name__ == "__main__":
    main()
