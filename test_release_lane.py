import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from release_lane import check, fixture

class GateTests(unittest.TestCase):
    def test_ready(self):
        self.assertEqual(check(fixture("catalog-ready"))["decision"], "ready")

    def test_stale_check_and_rollback_block(self):
        result = check(fixture("billing-blocked"))
        self.assertEqual(result["decision"], "blocked")
        self.assertEqual([c["code"] for c in result["checks"] if not c["passed"]],
                         ["ci.contract", "release.rollback"])

    def test_conflicting_duplicate_and_other_artifact(self):
        data = fixture("catalog-ready")
        data["checks"].append(data["checks"][0])
        data["checks"][1]["artifact"] = "sha256:" + "f" * 64
        result = check(data)
        self.assertEqual([c["code"] for c in result["checks"] if not c["passed"]],
                         ["ci.unit", "ci.integration"])

    def test_wrong_team_cannot_supply_evidence(self):
        data = fixture("catalog-ready")
        data["rollout"]["service"] = "billing-worker"
        self.assertEqual(check(data)["decision"], "blocked")

    def test_paths_not_fixture_ids(self):
        with self.assertRaises(ValueError):
            fixture("../../secret")

    def test_entry_point(self):
        for name, code in (("catalog-ready", 0), ("billing-blocked", 1)):
            result = subprocess.run([sys.executable, "release_lane.py", "--fixture", name],
                                    capture_output=True, text=True, check=False)
            self.assertEqual(result.returncode, code)
            self.assertEqual(json.loads(result.stdout), check(fixture(name)))

    def test_invalid_evidence_exit_code(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp, "invalid.json")
            for content in ('{"x":1,"x":2}', " " * 65537):
                path.write_text(content)
                result = subprocess.run([sys.executable, "release_lane.py", "--input", str(path)],
                                        capture_output=True, text=True, check=False)
                self.assertEqual(result.returncode, 2)
                self.assertFalse(result.stdout)
