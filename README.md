# Release Lane

![Release Lane: review evidence, then take the ready or blocked route](docs/release-lane.svg)

**[Review a sample release in the browser](https://grappepie.github.io/release-lane/)** · [Design notes](DESIGN.md)

An independent, open developer tool for checking release evidence. It gives a reviewer and a coding assistant the same deterministic answer to one question: **does this release candidate have the evidence our team requires?** The bundled examples are synthetic.

## DevOps workspace

Open **History & metrics** and select **Load sample history** to explore six synthetic reviews, a coverage regression and the checks that failed most often. Open **Policy editor** to create a policy for your services. **Integrations** shows CLI commands for CI, Kubernetes and notification channels.

[Operator guide](docs/operations.md) · [Coverage policy](examples/quality-policy.json) · [Evidence with coverage](examples/quality-evidence.json)

The review shows short commit and artifact identifiers. Copy retrieves the full value. Select Billing worker to compare the evidence commit with its candidate. New reports preserve a valid mismatched commit in the optional observed_commit field. Older reports without it remain readable. Comparisons expand matching abbreviations when the full values differ.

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

This prototype checks consistency of supplied JSON, **not provenance or authenticity**. The fixtures are intentionally synthetic. Production would need trusted CI identities, signed attestations, audited policy ownership and a time-bound exception workflow. An MVP result is not a deployment permission. CI tests the engine and exports coverage. The observer reads completed CI jobs. The separate Pages workflow publishes only the site on pushes to main.

Built with AI assistance; the source, tests and documented limits are available for review.

## Use it for your service

Run a check against your local evidence and separate policy:

```sh
python release_lane.py --input fixtures/catalog-ready.json --policy examples/policy.json
```

Copy `examples/policy.json` and replace the service names and required check names. The evidence entries use the same service, commit and image digest as the release candidate. Use a report-only rollout first. Keep a reviewed copy of policy outside changes from the service PR, and obtain evidence from a trusted CI job. A report confirms consistency, not the identity of an evidence producer.

Stdout defaults to JSON. Add `--format markdown` for a human-readable report. Exit code `0` means ready, `1` means blocked, and `2` means the input or invocation is invalid. Save the JSON for review or open it locally in the Pages demo. For sensitive operational data, consider using a local copy of the demo and redact artifacts before sharing reports. The MCP remains demo-only and does not read arbitrary paths.

## Adoption

Start with two volunteers in report-only mode. Measure how often teams use the check, how long they take to resolve failures, and how many blocks reviewers judge to be false positives. Add blocking checks only after review; keep the existing process as a fallback. No production measurements or deployment claims are made here.

[MIT license](LICENSE).

## Browser demo and GitHub Pages

Build the static demo from the same Python engine that powers the CLI:

```sh
python scripts/build_pages.py
python -m http.server 8000 --directory site-dist
```

Open http://localhost:8000. Choose one of three workflows. All files are read locally in the browser tab.

- **Interactive sample** starts with an original fixture. Change the test commit match, canary traffic, or rollback rehearsal to recompute the decision. Reset restores the fixture.
- **Evaluate evidence** reads raw JSON and an optional reviewed policy. Use the download buttons to start from working examples. The default policy covers catalog-api and billing-worker. Load both files before evaluating a custom service. Changing a file clears the last decision.
- **Open CLI report** displays an existing result, without recomputing it or authenticating its origin. Previously generated CLI reports without reason codes remain supported.

Filter to blockers for triage. JSON and Markdown exports always include every check. A report contains service names, commit IDs and artifact digests. Review these before sharing. Inputs are limited to 64 KiB each. Use plain JSON integers for canary percentages. The browser rejects decimal or exponent notation rather than rounding it to a valid integer.

The browser evaluator runs offline with the generated policy and remediation messages. Run `node scripts/smoke_pages.mjs` from the repository after the build to compare browser results against the Python engine. The CLI remains the automation interface. Each check now includes a machine-readable `reason` (null on success). If several problems affect one check, fix the reported issue and re-evaluate.

## GitHub Actions summary

After checking out the tool and providing the evidence and policy files, use this step to append a readable report. It preserves the CLI exit status. Use a reviewed source for the policy and avoid writing private identifiers to a public summary.

```yaml
- name: Review release evidence
  run: python release_lane.py --input evidence.json --policy policy.json --format markdown >> "$GITHUB_STEP_SUMMARY"
```

## Publishing

To publish from a GitHub repository, choose **Settings → Pages → Source → GitHub Actions**, then run the **Deploy demo to GitHub Pages** workflow on `main`. The workflow publishes only the generated static site, not repository docs or private research.
