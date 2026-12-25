# Release Lane

![Release Lane: review evidence, then take the ready or blocked route](docs/release-lane.svg)

**[Review a sample release in the browser](https://grappepie.github.io/release-lane/)** · [Design notes](DESIGN.md)

An independent, open developer tool for checking release evidence. It gives a reviewer and a coding assistant the same deterministic answer to one question: **does this release candidate have the evidence our team requires?** The bundled examples are synthetic.

## Run the demo

Requires Python 3.10+; the CLI uses only the standard library.

```sh
python release_lane.py --fixture catalog-ready
python release_lane.py --fixture billing-blocked  # exit 1 is expected
python -m unittest -v
```

The catalog requires unit and integration tests. Billing requires unit and contract tests. The billing example has a stale contract-test commit and no successful rollback rehearsal. Exit codes: 0 ready, 1 blocked, 2 invalid input or invocation. Use `--input path/to/evidence.json` to supply your own local document modeled on the fixtures.

The policy requires one passing record for each check, all tied to the same service, commit, and immutable artifact digest. It also requires a bounded canary plan and a distinct known rollback artifact with rehearsal evidence. A duplicate record fails closed. All checks provide stable codes and actionable next steps.

## Read-only MCP

```sh
python -m venv .venv
# Activate the virtual environment for your shell.
python -m pip install -r requirements-mcp.txt
python scripts/smoke_mcp.py
```

Register `mcp_server.py` as a local stdio server in your MCP client using absolute paths to the environment's Python and the script. The server has one fixture-only tool, `check_release_fixture`; allowed inputs are `catalog-ready` and `billing-blocked`. It does not accept arbitrary paths, access external services or deploy. The example agent skill is in `skills/release-readiness/SKILL.md`.

## Boundaries

This prototype checks consistency of supplied JSON, **not provenance or authenticity**. The fixtures are intentionally synthetic. Production would need trusted CI identities, signed attestations, audited policy ownership and a time-bound exception workflow. An MVP result is not a deployment permission. The GitHub Actions workflow runs tests and the sample decisions; it does not deploy or need credentials.

Built with AI assistance; the source, tests and documented limits are available for review.

## Use it for your service

Run a check against your local evidence and separate policy:

```sh
python release_lane.py --input fixtures/catalog-ready.json --policy examples/policy.json
```

Copy `examples/policy.json` and replace the service names and required check names. The evidence entries use the same service, commit and image digest as the release candidate. Use a report-only rollout first. Keep a reviewed copy of policy outside changes from the service PR, and obtain evidence from a trusted CI job. A report confirms consistency, not the identity of an evidence producer.

Stdout is JSON. Exit code `0` means ready, `1` means blocked, and `2` means the input or invocation is invalid. Save the JSON for review or open it locally in the Pages demo. For sensitive operational data, consider using a local copy of the demo and redact artifacts before sharing reports. The MCP remains demo-only and does not read arbitrary paths.

## Adoption

Start with two volunteers in report-only mode. Measure how often teams use the check, how long they take to resolve failures, and how many blocks reviewers judge to be false positives. Add blocking checks only after review; keep the existing process as a fallback. No production measurements or deployment claims are made here.

[MIT license](LICENSE).

## Browser demo and GitHub Pages

Build the static demo from the same Python engine that powers the CLI:

```sh
python scripts/build_pages.py
python -m http.server 8000 --directory site-dist
```

Open http://localhost:8000. Flip between the two sample releases or inspect a JSON report from the CLI. Imported files stay in the browser tab. To publish from a GitHub repository, choose **Settings → Pages → Source → GitHub Actions**, then run the **Deploy demo to GitHub Pages** workflow on `main`. The workflow publishes only the generated static site, not repository docs or private research.
