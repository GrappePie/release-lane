import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest.mock import patch
import integrations as ops
from release_lane import check, fixture, main, line_coverage, policy_config


class OperationalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = fixture("catalog-ready")
        self.path = self.write("e.json", self.data)
        self.report = check(self.data)

    def write(self, name, data):
        path = self.root / name
        path.write_text(json.dumps(data))
        return str(path)

    def cli(self, *options):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            status = main(["--input", self.path, *options])
        return status, out.getvalue(), err.getvalue()

    def test_coverage_history(self):
        policy = self.write("policy.json", {"version":"v1","services":{"catalog-api":["unit"]},
                         "coverage":{"minimum":80,"max_drop":2}})
        cov = self.write("coverage.json", {"totals":{"covered_lines":81,"num_statements":100}})
        old = self.write("summary.json", {"total":{"lines":{"total":100,"covered":85}}})
        self.assertEqual(line_coverage(old), 85)
        status, report, _ = self.cli("--policy", policy, "--coverage", cov, "--baseline", old,
                                    "--history", str(self.root / "history"))
        self.assertEqual(status, 1)
        saved = json.loads(next((self.root/"history").glob("*.json")).read_text())
        self.assertEqual(saved, json.loads(report))
        self.assertEqual(saved["checks"][-1]["reason"], "drop")
        self.assertEqual(self.cli("--policy",policy,"--coverage",cov)[0], 1)
        self.assertEqual(self.cli("--policy",policy)[0], 1)
        self.assertEqual(self.cli("--policy",policy,"--coverage",cov,"--baseline",cov)[0], 0)

    def test_invalid_policy(self):
        for value in [{"minimum":101},{"max_drop":-1},{"maximum":90},{"minimum":True},None]:
            with self.assertRaises(ValueError):
                policy_config(self.write("p.json", {"version":"v","services":{"a":["b"]},"coverage":value}))

    def test_actions_binding(self):
        with patch("integrations.github") as get:
            get.return_value = {"commit":self.data["commit"],"conclusion":"success",
                                "jobs":[{"name":"test","result":"success"}]}
            args = ["--github","a/b","--run","1","--require-job","test"]
            self.assertEqual(self.cli(*args)[0],0)
            get.return_value["jobs"][0]["result"] = "skipped"
            self.assertEqual(self.cli(*args)[0],1)
            get.return_value["commit"] = "0"*40
            self.assertEqual(self.cli(*args[:-2])[0],1)

    def test_github_pagination(self):
        run = {"status":"completed","repository":{"full_name":"a/b"},"run_attempt":2,
               "name":"CI","head_sha":"a"*40,"updated_at":"date","conclusion":"success"}
        page = {"total_count":2,"jobs":[{"name":"test","conclusion":"success"}]}
        with patch("integrations.fetch",side_effect=[run,page,page]) as fetch:
            self.assertEqual(len(ops.github("a/b",23)["jobs"]),2)
            self.assertIn("attempts/2/jobs?per_page=100&page=2",fetch.call_args.args[0][-1])

    def test_kube_read_only_and_live(self):
        obj = {"metadata":{"generation":2},"spec":{"replicas":2,"template":{"spec":{
                "containers":[{"name":"web","image":"repo/web@"+self.data["artifact"]}]}}},
               "status":{"observedGeneration":2,"replicas":2,"readyReplicas":2,
                         "availableReplicas":2,"updatedReplicas":2}}
        args = ["--context","qa","--deployment","api","--container","web"]
        with patch("integrations.fetch",return_value=obj) as fetch:
            self.assertEqual(self.cli(*args,"--verify-live")[0],0)
            self.assertIn("get",fetch.call_args.args[0])
            obj["status"]["observedGeneration"] = 1
            self.assertEqual(self.cli(*args,"--verify-live")[0],1)
            self.assertEqual(self.cli(*args)[0],0)
            obj["status"]["observedGeneration"] = 2
            obj["spec"]["template"]["spec"]["containers"][0]["image"]="repo/web:latest"
            self.assertEqual(self.cli(*args,"--verify-live")[0],1)
            obj["status"]["conditions"]=[{"status":"False","reason":"ProgressDeadlineExceeded"}]
            self.assertEqual(json.loads(self.cli(*args)[1])["kubernetes"]["state"],"stalled")

    def test_notifications(self):
        urls = {"SLACK_WEBHOOK_URL":"https://hooks.slack.com/services/T/B/fake",
                "DISCORD_WEBHOOK_URL":"https://discord.com/api/webhooks/123/fake"}
        with patch.dict(os.environ,urls), patch("urllib.request.build_opener") as opener:
            args = ["--notify","slack","--notify","discord"]
            status, _, err = self.cli(*args)
            self.assertEqual(status,0)
            self.assertIn("allowed_mentions",err)
            opener.assert_not_called()
            client = opener.return_value
            client.open.return_value.__enter__.return_value.status=204
            self.assertEqual(self.cli(*args,"--send")[0],0)
            self.assertEqual(client.open.call_count,2)
            client.open.side_effect = OSError("private URL fake")
            status,report,err = self.cli(*args,"--send")
            self.assertEqual(status,2)
            self.assertNotIn("fake",report+err)
            self.assertEqual(json.loads(report)["decision"],"ready")

    def test_reject_misdirected_webhook(self):
        with patch.dict(os.environ,{"SLACK_WEBHOOK_URL":"https://example.org/"}):
            self.assertEqual(self.cli("--notify","slack","--send")[0],2)
