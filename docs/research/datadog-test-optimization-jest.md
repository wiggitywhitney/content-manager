# Research: Datadog Test Optimization for Jest 30 on GitHub Actions

**Project:** content-manager
**Last Updated:** 2026-12-23

## Update Log
| Date | Summary |
|------|---------|
| 2026-12-23 | Initial research. Builds on [datadog-dogfooding.md](datadog-dogfooding.md), which chose Test Optimization. |

## Findings

### Summary

Set it up by hand: `dd-trace` as a dev dependency, and agentless mode turned on in the test step's `env`. With no API key, dd-trace logs one message, turns itself off, and Jest runs normally. Do not use the GitHub Action here, because it gives the key to every later step in the job.

### Surprises & Gotchas

- 🟢 **A key in the test step's environment also reaches the code under test.** This repo's `src/` sends metrics whenever `DD_API_KEY` is set. Measured on 2026-12-23 with a dummy key: one unit test run made 114 real calls to `api.datadoghq.com/api/v2/series` with made-up `content_manager.social_post.result` values. A Jest `setupFiles` entry that deletes `DD_API_KEY` brought that to 0, and test results were still sent. dd-trace reads the key before the setup file runs, and Jest gives each test file its own copy of `process.env`.
- 🟢 **The key alone does not turn on agentless mode.**
  - **Source says:** "`DD_CIVISIBILITY_AGENTLESS_ENABLED=true` selects Agentless mode. `DD_API_KEY` provides authentication but does not enable Agentless mode." ([JavaScript and TypeScript Tests](https://docs.datadoghq.com/tests/setup/javascript/))
- 🟢 **Set `NODE_OPTIONS` on the test step only.**
  - **Source says:** "This does not work because `NODE_OPTIONS` are interpreted by every node process, including `npm install`. If you try to import `dd-trace/ci/init` before it's installed, this step fails." ([JavaScript and TypeScript Tests](https://docs.datadoghq.com/tests/setup/javascript/))
- 🟢 **A missing key once made Playwright pass without running any tests.** Closed 2026-09-21. Jest was not named in the report, and it does not happen with Jest 30 and dd-trace 6.32.0 (see the measurements below). Recheck if this repo adds Playwright.
  - **Source says:** "loading `dd-trace/ci/init` makes `playwright test` exit **0 without running any tests**, printing nothing." ([dd-trace-js #10396](https://github.com/DataDog/dd-trace-js/issues/10396))
- 🟢 **Jest's `--forceExit` can lose results.** This repo does not use it.
  - **Source says:** "Jest's --forceExit option may cause data loss." ([JavaScript and TypeScript Tests](https://docs.datadoghq.com/tests/setup/javascript/))

### Agentless setup by hand compared with the GitHub Action

| | By hand | `datadog/test-visibility-github-action@v3` |
|---|---|---|
| Who sees the API key | The test step | Every later step in the job. Its `action.yml` runs `echo "DD_API_KEY=..." >> "$GITHUB_ENV"` |
| dd-trace version | `package-lock.json`, with an integrity hash | Pinned by the action release (6.27.0 when read), installed with `npm install -g` |
| Extra code that runs | None | A script downloaded from `install.datadoghq.com`, checked against a checksum |
| API key input | Optional | `required: true` |
| Setup | One dev dependency and six `env` values | One step, placed right before the tests |
| Local runs | Unchanged, because nothing loads dd-trace unless `NODE_OPTIONS` says so | Not applicable |

🟢 High confidence, from the action's [`action.yml`](https://github.com/DataDog/test-visibility-github-action/blob/main/action.yml) and [README](https://github.com/DataDog/test-visibility-github-action).

### Behavior when DD_API_KEY is missing

🟢 High confidence, from the source and from measurement.

- **Source says:** "`DD_CIVISIBILITY_AGENTLESS_ENABLED` is set, but neither DD_API_KEY nor DATADOG_API_KEY are set in your environment, so dd-trace will not be initialized." (`ci/init.js` in dd-trace 6.32.0, which then sets `shouldInit = false`)

Measured on 2026-12-23 with Node 22.24.0, Jest 30, and dd-trace 6.32.0:

| Case | Result |
|---|---|
| Empty key, this repo's unit tests | Every test ran and passed. Nothing was sent |
| Key Datadog rejects, this repo's unit tests | Every test ran and passed |
| Empty key, one failing and one passing test | Exit 1, 1 failed and 1 passed |
| Key Datadog rejects, same two tests | Exit 1, 1 failed and 1 passed |

GitHub passes an unset secret as an empty string, so the empty key is the case that matters for a pull request from a fork.

### Versions

- 🟢 Jest 28.0.0 or later is supported by dd-trace v6, only with the `node` and `jsdom` environments and the `jest-circus` runner. This repo uses the defaults, which qualify.
- 🟢 dd-trace 6.32.0 needs Node 22 or later (`engines` in its `package.json`). CI uses Node 22.
- The search found no known issue specific to Jest 30.

### Caveats

- `package.json` allows Node 20.9 or later, but dd-trace v6 does not support Node 20. This matters only when dd-trace is loaded.
- Bats tests are not reported to Test Optimization.

## Sources
- [JavaScript and TypeScript Tests](https://docs.datadoghq.com/tests/setup/javascript/): setup, agentless mode, `NODE_OPTIONS`, limitations
- [test-visibility-github-action](https://github.com/DataDog/test-visibility-github-action): `action.yml` and README
- [dd-trace-js #10396](https://github.com/DataDog/dd-trace-js/issues/10396): Playwright running no tests when the key is missing
- `ci/init.js` and `package.json` in the published dd-trace 6.32.0 package
