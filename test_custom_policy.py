import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from release_lane import check, fixture, load_policy

class CustomPolicyTests(unittest.TestCase):
    def test_cli_accepts_a_custom_service(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            fake = fixture("catalog-ready")
            fake["service"] = "demo-api"
            for section in [*fake["checks"], fake["rollout"], fake["rollback"]]:
                section["service"] = "demo-api"
            (root/"evidence.json").write_text(json.dumps(fake))
            (root/"policy.json").write_text(json.dumps(
                {"version": "pilot-1", "services": {"demo-api": ["unit", "integration"]}}))
            run = subprocess.run([sys.executable, "release_lane.py", "--input",
                str(root/"evidence.json"), "--policy", str(root/"policy.json")],
                capture_output=True, text=True)
            self.assertEqual(run.returncode, 0, run.stderr)
            report = json.loads(run.stdout)
            self.assertEqual((report["service"], report["policy_version"]), ("demo-api", "pilot-1"))

    def test_invalid_policy_cannot_disable_checks(self):
        for checks in ([], ["unit", "unit"], [{}], ["bad name"]):
            with tempfile.TemporaryDirectory() as temp:
                p = Path(temp)/"policy.json"
                p.write_text(json.dumps({"version":"1", "services":{"x":checks}}))
                with self.subTest(checks=checks), self.assertRaises(ValueError):
                    load_policy(p)
        with self.assertRaises(ValueError):
            check(fixture("catalog-ready"), {}, "pilot-1")
