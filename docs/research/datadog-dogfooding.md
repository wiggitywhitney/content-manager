# Research: Datadog Products to Dogfood in content-manager

**Project:** content-manager
**Last Updated:** 2026-12-23

## Update Log
| Date | Summary |
|------|---------|
| 2026-12-22 | Initial research. Builds on [datadog-ci-observability.md](datadog-ci-observability.md) (June 2026), which covers CI Visibility setup, log forwarding, and custom metrics. |
| 2026-12-22 | Decisions: Datadog price is not a factor (removed the price table), and the scheduler moves without a one-week overlap. Named Bits Investigation as its own step and regrouped the work by dependency. |
| 2026-12-22 | The work is now two PRDs and one issue. Synthetics moves into the scheduler PRD and goes first. Settled the schedule format and Synthetics time windows from the API definitions, and confirmed that the public feeds and run history can be read without a login. |
| 2026-12-23 | Shortened the proof period before Google is deleted to two on-time runs (PRD #152, Decision 9). |

## Findings

### Summary

- **Automatic fix PRs:** yes. A Bits Autonomous Ops scope watches the failure monitor, Bits Investigation finds the cause, and Bits Code opens a pull request. It never merges.
- **Replacing Google Cloud Scheduler + Cloud Workflows:** yes. Datadog Workflow Automation has a schedule trigger and an action that starts GitHub Actions workflows.
- **Prerequisite:** the repo has no pull request checks, so nothing would test a fix PR. Add those first.

### What is already on (checked in the live org, 2026-12-22)

| Product | State |
|---|---|
| CI Visibility | On for this repo. 43 pipeline runs in 14 days: 38 success, 5 error |
| CI job logs in Log Management | On. About 30,000 `source:github` lines in 14 days (org-wide; two repos have CI Visibility on) |
| CI Logs Analysis (LLM failure classification) | On. Failed jobs carry a generated error message, domain, and subdomain |
| Monitors | 3, all OK |
| Test Optimization | No data (the API returned "No valid indexes specified") |
| Code Security | No data (the API returned "No security findings available") |
| Synthetics | 0 tests |
| Bits Code, Bits Investigation, Bits Chat | No AI Credits usage metrics in 30 days |

Not checked, because the API does not expose them: the GitHub App's permissions, whether AI products are enabled for the org, and the Auto Job Retries setting.

### Surprises & Gotchas

- 🟢 **None of the last five failed runs needed a code fix.** All five (2026-12-17 to 2026-12-21) came from Micro.blog credentials: two "Invalid token" 401s, then three page-visibility failures caused by the rejected XML-RPC token (issue #148). A code-fix agent can diagnose these but cannot rotate a token.
- 🟢 **No workflow runs on pull requests, and `npm test` never runs in CI.** `daily-sync.yml` is the only workflow. It runs the integration and e2e suites on the daily schedule. Bits Code's CI Auto-fix has no checks to read until a pull request workflow exists.
- 🟢 **Leave Auto Job Retries off for this repo.** It re-runs failed jobs, and re-running `daily-sync` can post to social platforms.
  - **Source says:** "Datadog reruns every failed job in the workflow through a single GitHub API call." It needs the GitHub App to have "Actions: Write". ([Automatic Job Retries](https://docs.datadoghq.com/continuous_integration/pipelines/automatic_retries/))
  - **Interpretation:** give Workflow Automation its own GitHub App for dispatching. The CI Visibility GitHub App already had Actions: Write when its installation page was checked on 2026-12-24, so keep Automatic Job Retries off for this repo.
- 🟢 **The npm test scripts would silently disable Test Optimization.** `test:integration` and `test:e2e` set `NODE_OPTIONS=--experimental-vm-modules`, which overwrites a `NODE_OPTIONS` set by the workflow.
  - **Source says:** "If you set a value for `NODE_OPTIONS`, make sure it does not overwrite `-r dd-trace/ci/init`. This can be done using the `${NODE_OPTIONS:-}` clause". ([JavaScript and TypeScript Tests](https://docs.datadoghq.com/cicd/test_optimization/setup/javascript/))
- 🟢 **Bits Code has no internet access by default**, and has only the secrets you give it. **Interpretation:** it cannot post to social platforms from its sandbox. Do not add platform tokens to its environment.
  - **Source says:** "By default, Bits Code has **no internet access** during agent execution." ([Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/))
- 🟡 **Bits Code reads `CLAUDE.md` and `.claude/skills/`.** The docs do not say whether it finds this repo's file at `.claude/CLAUDE.md`. Check in the first session; add a root `AGENTS.md` that points to it if not.
- 🟢 **Names changed since June.** "Bits AI Dev Agent" is Bits Code, CI Visibility is now part of CI/CD Optimization, and job log collection is called Logs Storage.

### 1. Detect a failure, fix the code, open a PR

🟢 High confidence on the mechanism. 🟡 Medium on how well it handles CI logs from a script repo, since the docs describe service monitoring.

Flow: failure monitor alerts → Autonomous Ops scope → Bits Investigation → Bits Code → pull request → Whitney reviews and merges.

- **Source says:** "To have Bits open pull requests for you, enable auto-push. By default, you create the pull request from the suggested fix." ([Bits Remediation](https://docs.datadoghq.com/bits_ai/bits_remediation/))
- **Source says:** "Auto-push only opens PRs or MRs and pushes changes; it never merges code." ([Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/))
- **Source says:** supported monitor types include "Logs", and data sources include "Source code (GitHub only)". ([Investigate Issues](https://docs.datadoghq.com/bits_ai/bits_investigation/investigate_issues/))

Setup:
1. GitHub App permissions: Contents read and write, Pull requests read and write, Push events. For CI log iteration, add Checks read, Commit statuses read, and the Check run, Check suite, Issue comment, and Status events.
2. In Bits Code settings, map service `content-manager` to this repo and configure a Node 22 environment with `npm ci`.
3. Create a "Watch monitor alerts" scope covering only the daily-sync failure monitor. All three monitors share the tag `service:content-manager`, so add a distinguishing tag to `datadog/monitors/daily-sync-failure.json`. The token and liveness alerts are not code problems.
4. Scope guidance: credential failures need a token rotation, not a code change; never re-run the workflow.
5. Turn on auto-push after reviewing a few suggested fixes.

First trial: issue #138 (the sync rebuilds a post every run). It is a real, reproducible code bug, so it tests Bits Code without waiting for a failure.

Alternative: the "Fix frequent errors for a repo" automation template, which scans "the last 24 hours of logs" and opens a PR ([Automations](https://docs.datadoghq.com/bits_ai/bits_code/automations/)). It runs on a schedule, so it uses credits on days when nothing failed. The scope is the better fit.

### 2. Replace Google Cloud Scheduler + Cloud Workflows

🟢 High confidence that Workflow Automation can do this. 🟡 Two details need a check in the UI, listed below.

- **Source says:** "On the workflow canvas, click Add an Automated Trigger and select Schedule." ([Trigger a workflow](https://docs.datadoghq.com/actions/workflows/trigger/))
- **Source says:** GitHub Actions example actions include "Trigger github actions workflow run". ([IDP Integrations](https://docs.datadoghq.com/internal_developer_portal/integrations/))
- **Source says:** with a GitHub App connection, Datadog uses the app credentials "to request short-lived access tokens automatically". ([GitHub App Connection](https://docs.datadoghq.com/actions/connections/github_app/))

| | Google (current) | Datadog Workflow Automation |
|---|---|---|
| Pieces | Scheduler job, workflow, service account, IAM bindings | One workflow, one GitHub App connection, one service account |
| GitHub credential | Long-lived token shared with other repos | Short-lived tokens from an app limited to this repo |
| Run history | Google Cloud console | Datadog, beside the monitors and CI runs |
| Track record | First successful dispatch 2026-12-22 17:17 UTC; earlier attempts got 403 | None here |
| Definition in git | Yes | Possible through the [Create a Workflow API](https://docs.datadoghq.com/api/latest/workflow-automation/create-a-workflow/) |

**Main tradeoff:** the liveness monitor is also in Datadog, so one Datadog outage could stop both the trigger and the alert about it. GitHub's own crons stay as a backup trigger, though they run hours late.

**Schedule format:** a schedule trigger holds one `rruleExpression`, and "each trigger type may appear at most once" in a workflow. ([Create a Workflow API](https://docs.datadoghq.com/api/latest/workflow-automation/create-a-workflow/))

**Check before building:**
- Whether one recurrence rule can cover 13:17, 17:17, and 21:17 UTC. If not, use three workflows.
- Whether the action accepts workflow inputs. The run must send `trigger`, or `scripts/determine-slot.sh` treats it as manual. If it does not, use the HTTP action.
- The docs give no guarantee of on-time starts. Measure it.

**Cutover:** only one trigger is on at a time. Google is deleted after two on-time runs in a row on the Datadog trigger. The steps are in [PRD #152](../../prds/152-datadog-trigger-and-synthetics.md).

### 3. Other products

| Product | Verdict | Why |
|---|---|---|
| Test Optimization | Adopt with the PR workflow | Supports Jest >= 28 on Node 22 (dd-trace v6). The repo uses Jest 30. Test jobs need `DD_API_KEY`, which only the `daily-sync` job reads today |
| Code Security: SCA and SAST | Adopt | Hosted scanning, no workflow change. `npm audit --omit=dev` shows 10 vulnerable packages (8 high, 2 moderate), including the `@atproto/*` packages, `sharp`, and `ws`. Bits Code can open fix PRs |
| Code Security: Secret Scanning | Adopt | The repo is public. The first hosted scan covers full Git history |
| Synthetics API tests | Adopt first | Check that runs start on time and that posts really appear. Four posts silently missed cross-posting (issue #149) and no monitor noticed. LinkedIn can't be checked without a login |
| Software Catalog entry | Adopt, small | Links the service to its repo for Code Security and Bits |
| Error Tracking for logs | Later | Needs a `service`, an error status, and `error.kind` or `error.stack`. Forwarded CI logs are plain text, so scripts would have to send structured logs |
| Workload Identity Federation for GitHub Actions | Later | Removes the stored Datadog API key. In Preview |
| Google Cloud Workflows integration | Only if Google stays | Reports started and finished executions, so it would have shown the failing dispatches |
| APM, Profiler, RUM, Infrastructure | Skip | Short scripts on hosted runners, with no service to watch |
| Auto Job Retries | Keep off | Can re-run a posting job |
| Agent Observability | Skip | The repo makes no LLM calls |

### Recommendation

1. **[PRD #152](../../prds/152-datadog-trigger-and-synthetics.md):** Synthetics checks first, then the scheduler move to Workflow Automation, proven by those checks. Finish it before PRD #145 (README refresh) documents how runs are triggered.
2. **[PRD #153](../../prds/153-automatic-fix-pull-requests.md):** a pull request workflow with Test Optimization, then Bits Code tried on issue #138, then Bits Investigation on the failure monitor.
3. **[Issue #154](https://github.com/wiggitywhitney/content-manager/issues/154):** Code Security hosted scanning. GitHub's own secret scanning and push protection are already on and stay on; its dependency alerts are off.

### Prior work in this repo

No open PRD or issue covers dogfooding. PRD #86 (Pipeline Observability and Alerting, closed 2026-06-16) is the closest; it added CI Visibility, log forwarding, two monitors, and a dashboard. PRD #125 plans one more metric, event, and monitor, and does not conflict with this.

## Sources
- [Bits Code](https://docs.datadoghq.com/bits_ai/bits_code/): supported products, skills, CI Auto-fix
- [Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/): permissions, auto-push, internet access
- [Bits Code Automations](https://docs.datadoghq.com/bits_ai/bits_code/automations/): triggers, templates
- [Bits Remediation](https://docs.datadoghq.com/bits_ai/bits_remediation/): code fixes from investigations
- [Bits Autonomous Operations](https://docs.datadoghq.com/bits_ai/bits_autonomous_operations/): scopes, quotas
- [Investigate Issues](https://docs.datadoghq.com/bits_ai/bits_investigation/investigate_issues/): supported monitors and data sources
- [AI Credits](https://docs.datadoghq.com/account_management/billing/ai_credits/): what is billed
- [Trigger a workflow](https://docs.datadoghq.com/actions/workflows/trigger/): schedule trigger
- [Workflow access and authentication](https://docs.datadoghq.com/actions/workflows/access_and_auth/): service account identity
- [GitHub App Connection](https://docs.datadoghq.com/actions/connections/github_app/): short-lived tokens
- [Workflow Automation billing](https://docs.datadoghq.com/account_management/billing/workflow_automation/): per-run billing
- [IDP Integrations](https://docs.datadoghq.com/internal_developer_portal/integrations/): GitHub Actions dispatch action
- [GitHub Actions Setup for CI Visibility](https://docs.datadoghq.com/cicd/ci_visibility/github/): current names, Logs Analysis
- [Automatic Job Retries](https://docs.datadoghq.com/continuous_integration/pipelines/automatic_retries/): re-run behavior
- [JavaScript and TypeScript Tests](https://docs.datadoghq.com/cicd/test_optimization/setup/javascript/): Jest support, `NODE_OPTIONS`
- [SAST setup](https://docs.datadoghq.com/security/code_security/static_analysis/setup/): hosted scanning, permissions
- [Secret Scanning](https://docs.datadoghq.com/security/code_security/secret_scanning/): Git history scan
- [Backend error logs](https://docs.datadoghq.com/error_tracking/backend/logs/): required attributes
- [Google Cloud Workflows integration](https://docs.datadoghq.com/integrations/google-cloud-workflows/): execution metrics
- [Workload Identity Federation](https://docs.datadoghq.com/account_management/workload_identity_federation/): GitHub Actions in Preview
- [Create a Workflow API](https://docs.datadoghq.com/api/latest/workflow-automation/create-a-workflow/): schedule format, permissions
- [HTTP Testing](https://docs.datadoghq.com/synthetics/api_tests/http_tests/): JavaScript assertions
- [Multistep API Testing](https://docs.datadoghq.com/synthetics/multistep/): extracted values, step limits
