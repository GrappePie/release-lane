import json
import unittest
import subprocess
import sys
from copy import deepcopy
from release_lane import check, fixture


def cases():
    base = fixture("catalog-ready")
    yield base, None
    yield fixture("billing-blocked"), "commit"
    for key, value, expected in [
        ("service", "other", "service"), ("commit", "b"*40, "commit"),
        ("artifact", "sha256:"+"e"*64, "artifact"), ("status", "failed", "failed")
    ]:
        data = deepcopy(base)
        data["checks"][0][key] = value
        yield data, expected
    for n, expected in [(0, "missing"), (2, "duplicate")]:
        data = deepcopy(base)
        data["checks"] = [data["checks"][0]] * n + data["checks"][1:]
        yield data, expected
    for value in [True, "10", 0, 1, 25, 26, None, 5.5]:
        data = deepcopy(base)
        data["rollout"]["canary_percent"] = value
        yield data, None if type(value) is int and value in (1, 25) else "percent"
    for value, expected in [(base["artifact"], "same"), ("invalid", "digest")]:
        data = deepcopy(base)
        data["rollback"]["previous_artifact"] = value
        yield data, expected
    for section, expected in [("rollback", "rollback"), ("rollout", "plan")]:
        data = deepcopy(base)
        del data[section]
        yield data, expected
    data = deepcopy(base)
    data["rollback"]["rehearsed"] = 1
    yield data, "rehearsal"


class Diagnostics(unittest.TestCase):
    def test_markdown_exit_status(self):
        for name, status in (("catalog-ready", 0), ("billing-blocked", 1)):
            proc = subprocess.run([sys.executable, "release_lane.py", "--fixture", name,
                                   "--format", "markdown"], capture_output=True, text=True)
            self.assertEqual(proc.returncode, status, proc.stderr)
            self.assertIn("PASS ci.unit", proc.stdout)
            if status:
                self.assertIn("FAIL ci.contract", proc.stdout)
                self.assertIn("Commit mismatch", proc.stdout)

    def test_reasons(self):
        for data, reason in cases():
            with self.subTest(reason=reason):
                report = check(data)
                self.assertEqual(report["decision"], "blocked" if reason else "ready")
                failed = [c["reason"] for c in report["checks"] if not c["passed"]]
                self.assertEqual(failed[0] if failed else None, reason)


if __name__ == "__main__":
    print(json.dumps([[data, check(data)] for data, _ in cases()]))
