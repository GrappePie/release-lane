# Operating Release Lane

## Local workspace

Build and serve from the repository root with Python 3.10 or newer. The static page never requests credentials.

```sh
python scripts/build_pages.py
python -m http.server 3150 --bind 127.0.0.1 --directory site-dist
```

Choose **Evaluate evidence** and load both quality files from examples. Coverage is 82%, above the 80% minimum, but the drop from 85% exceeds the allowed two percentage points. Import the policy in **Policy editor** and try a limit of 3. Select **Use in review** and evaluate again. Export and review policy changes before adopting them.

Save both results to **History & metrics**. Compare checks, version, artifact and coverage for the same service and sample status. Account for policy changes before attributing a regression to code. The dashboard counts saved reviews, not unique commits or deployments. Failure frequency uses the selected reviews as denominator. Coverage shows the ten most recent measured reviews. Undated imports use import time. Sample labels are informational and can be missing on legacy reports.

History stays in memory unless you enable device storage. Local storage is unencrypted and shared on the same origin. Use a dedicated local origin for sensitive data. Uncheck the option to remove the saved copy. Keep one tab for edits. Limits are 200 reviews and 64 KiB per imported report. For long-term retention use a private history directory outside source control.

```sh
python release_lane.py --input examples/quality-evidence.json --policy examples/quality-policy.json --history reviews
```

The sample exits 1 by design. Import the dated JSON files in History. The browser never scans directories automatically.

## Coverage and regression

```sh
python release_lane.py --input evidence.json --policy policy.json --coverage coverage.json --baseline previous.json --history reviews
```

Use either inline candidate-bound coverage or external files. Supported formats are coverage.py JSON totals and Istanbul coverage-summary.json lines, up to 16 MiB per file. Use nonzero totals and identical scope and measurement methods. The CLI binds external measurements to the supplied candidate by operator assertion. It cannot prove their origin. Optional coverage.minimum and coverage.max_drop thresholds apply to all services. A missing required result blocks review. Drops are measured in percentage points. CI exports line coverage for the two Python modules. Download a comparable baseline from an earlier trusted run.

## GitHub Actions

```sh
python release_lane.py --input evidence.json --github OWNER/REPO --run 123456 --require-job test --history reviews
```

Install and authenticate gh for github.com with Actions read permission. In Actions supply GH_TOKEN from a scoped runner token. Repeat --require-job for additional exact job names. Alternatively use --workflow ci.yml for the latest completed push across branches. Prefer a specific run ID for promotion. The integration checks commit, overall conclusion and requested jobs. Missing, skipped or duplicate required jobs block. All jobs are checked before keeping the first 30 in the report. These checks supplement the local evidence and cannot prove artifact identity.

The observer listens for completed main-branch push runs of Release Lane checks. It reads jobs into a summary and an actions.json artifact without executing upstream code. This snapshot is not a complete release report. Adapt the workflow name and branch for other repositories. See [workflow jobs](https://docs.github.com/en/rest/actions/workflow-jobs).

## Kubernetes

```sh
python release_lane.py --input evidence.json --context staging --namespace payments --deployment api --container web --history reviews
```

Use trusted kubectl configuration with read access to the named deployment. Only get deployment is invoked. Before rollout, the live image may legitimately differ. After rollout add --verify-live to require a current generation, all replicas updated, ready and available, and an exact image digest. Paused, scaled-down or stalled deployments block this check. Matching uses the deployment template, not running container IDs. See [Deployment status](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/).

## Slack and Discord

```sh
python release_lane.py --input evidence.json --notify slack --notify discord
```

Preview JSON goes to stderr. Only add --send in an authorized job with SLACK_WEBHOOK_URL or DISCORD_WEBHOOK_URL injected as secrets. See [Slack incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) and [Discord webhooks](https://docs.discord.com/developers/resources/webhook). Never supply URLs as arguments. Messages contain service, decision, abbreviated commit and up to eight failing check codes. Fixtures and marked synthetic input are preview-only. One attempt per channel with no redirects. A delivery error exits 2 after printing the decision. Check successful deliveries before retrying. Keep credentials out of Pages.

## Verification

Run python -m unittest -v, python scripts/build_pages.py and node scripts/smoke_pages.mjs. Install requirements-mcp.txt in a virtual environment for python scripts/smoke_mcp.py. MCP remains fixture-only. Adapter tests simulate external responses.

For the optional browser test, make Playwright and its Chromium browser available locally. Run the server on port 3150 as above, then run `node scripts/browser_ops.cjs` from the repository root. This uses a fresh browser context for policy validation, history, comparisons, opt-in persistence and responsive checks.
