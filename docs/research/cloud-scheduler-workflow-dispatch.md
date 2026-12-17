# Research: Cloud Scheduler triggering GitHub workflow_dispatch

**Project:** content-manager
**Last Updated:** 2026-12-16

## Update Log
| Date | Summary |
|------|---------|
| 2026-12-16 | Initial research |
| 2026-12-16 | Added Cloud Workflows as the middle step so the GitHub token stays only in Secret Manager. Replaced the recommendation to store the token as a Scheduler header, which Whitney rejected because it stores the token unprotected in the job spec. |

## Findings

### Summary

GitHub's `schedule` trigger has been creating runs hours late (or not at all) since late August 2026, while `workflow_dispatch` runs triggered through the REST API start within seconds. A single Cloud Scheduler HTTP job that POSTs to the workflow dispatch endpoint fixes the timing and fits inside the free tier (3 jobs per billing account). The catch: custom HTTP headers on a Scheduler job, including an `Authorization` header carrying a GitHub token, are stored in plain text and readable by anyone with `roles/viewer` on the project.

### Surprises & Gotchas

- 🟢 **Scheduler header values are plain text in the job spec.** There is no Secret Manager reference for headers. `authorization_header` only supports `oauthToken`/`oidcToken` (Google-minted tokens), which GitHub won't accept. Anyone with `cloudscheduler.jobs.get` (granted by `roles/viewer`) can read a static token with `gcloud scheduler jobs describe`.
  - **Source says:** "If specified, all `Authorization` headers in the `HttpTarget.headers` field will be overridden." ([REST Resource: projects.locations.jobs](https://docs.cloud.google.com/scheduler/docs/reference/rest/v1/projects.locations.jobs))
  - **Source says:** "Anything holding cloudscheduler.jobs.get — which roles/viewer grants — can read it out of the job spec" ([doula-cloud issue #1052](https://github.com/markgoho/doula-cloud/issues/1052))
- 🟢 **Paused jobs are still billed.** Delete the job to stop charges.
  - **Source says:** "A paused job is counted as a job." ([Cloud Scheduler pricing](https://cloud.google.com/scheduler/pricing))
- 🟢 **The dispatch endpoint now returns 200 with a run ID**, not the 204 that older tutorials show. Response body includes `workflow_run_id`, `run_url`, `html_url`. ([Create a workflow dispatch event](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event))
- 🟢 **Fine-grained PAT needs "Actions: write"**, not "Contents: write" (that one is for `repository_dispatch`).
  - **Source says:** "`POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches` | write" under "Actions" ([Permissions required for fine-grained PATs](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens))
- 🟢 **Fine-grained PATs can be set to never expire, but are auto-revoked if unused for a year or pushed to a public repo.**
  - **Source says:** "Configurable (up to 1 year, or no expiration)" and "Revoked automatically if pushed to a public repository or gist, or if unused for one year." ([GitHub credential types](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/github-credential-types))
- 🟢 **Content-Type defaults to `application/octet-stream`** when a body is set; GitHub needs `Content-Type: application/json`, so pass it in `--headers`.
- 🟢 **Retries default to zero.** `--max-retry-attempts` range 0–5, default 0. `attemptDeadline` for HTTP targets defaults to 3 minutes, allowed 15s–30m.
- 🟢 **Location can't be changed after creation**; `--location` defaults to the App Engine app's region, so pass it explicitly when the project has no App Engine app. No App Engine app is required for HTTP targets ([Manage cron jobs](https://docs.cloud.google.com/scheduler/docs/creating)).
- 🟢 **Time zone defaults to UTC**; `--time-zone` takes tz database names (e.g. `America/Chicago`), which follows DST automatically.
- 🟢 **One job = one bill regardless of executions**, so a single cron like `17 13,17,21 * * *` costs one job.
  - **Source says:** "A job is not billed for individual executions." and "Each Google billing account gets 3 jobs per month free." / "the free tier is measured at the account level not the project level." ([Cloud Scheduler pricing](https://cloud.google.com/scheduler/pricing))

### GitHub schedule vs. dispatch timing

- 🟢 **Source says:** "workflow_dispatch on the same workflow starts within seconds, every time" and "Dispatch always started in 7 to 12 seconds." Scheduled runs reported 2–8 hours late since 2026-08-26; "in every run created_at == run_started_at" (the run is created late, not queued). No GitHub staff response. ([community discussion #207346](https://github.com/orgs/community/discussions/207346))
- 🟡 Later reports (December 2026) describe 15–17 hour delays across repositories (discussion #215300, via search summary; not fetched). This matches content-manager's own Datadog logs: daily-sync runs started 14–22 hours late from 2026-12-07 to 2026-12-16.
- **Interpretation:** dispatch runs avoid the delayed schedule path. If both triggers stay enabled, the workflow must tolerate duplicate runs (content-manager does in its default one-post-per-day mode, through posted-today checks and queued concurrency; two-post mode skips the posted-today check, so an on-time cron run and a Scheduler run in the same slot can each post until that mode gets its own same-day guard).

### Pricing

| Item | Value |
|---|---|
| Per job | $0.10 per 31 days, billed per day |
| Free tier | 3 jobs per month per **billing account** (shared across projects) |
| Executions | Not billed |

### Relevant gcloud flags (`gcloud scheduler jobs create http`)

`--schedule`, `--uri`, `--http-method` (default post), `--headers KEY=VALUE,...` (not repeatable), `--message-body`, `--time-zone` (default UTC), `--location`, `--attempt-deadline`, `--max-retry-attempts` (0–5, default 0), `--min-backoff` (default 5s), `--max-retry-duration` (default unlimited). ([gcloud reference](https://docs.cloud.google.com/sdk/gcloud/reference/scheduler/jobs/create/http))

### Cloud Workflows as the dispatcher (chosen design)

Scheduler starts a Cloud Workflows execution using a Google-issued OAuth token from a service account, so the Scheduler job holds no secret. The workflow reads the GitHub token with the Secret Manager connector and calls GitHub with `http.post`.

- 🟢 **Free tier:** "5,000 internal steps per month" and "2,000 external HTTP calls per month"; limits "are calculated per billing account." Requests to `*.googleapis.com` and connector calls are internal steps; requests to external APIs are external. One dispatch is about 4 internal steps + 1 external, about 93 runs/month. ([Workflows pricing](https://cloud.google.com/workflows/pricing), [Free Tier](https://docs.cloud.google.com/free/docs/free-cloud-features))
- 🟢 **Call logging leaks secrets:** with `log-all-calls`, an `accessString` secret "is not redacted, and is printed in plain text to the logs." ([accessString reference](https://docs.cloud.google.com/workflows/docs/reference/googleapis/secretmanager/v1/projects.secrets.versions/accessString)) Deploy with `--call-log-level=log-none` (gcloud's `none` default only defers to another level) and send `callLogLevel: LOG_NONE` on each execution.
- 🟢 **Detailed execution history records variable values**, which would include the token; Basic does not. Deploy with `--execution-history-level=execution-history-basic`. ([View history of execution steps](https://docs.cloud.google.com/workflows/docs/debug-steps))
- 🟢 **`http.post`** JSON-encodes a map body, raises `HttpError` for status >= 400, and returns `body`, `code`, `headers`. ([http.post](https://docs.cloud.google.com/workflows/docs/reference/stdlib/http/post)) Catch the error and re-raise with only the status code, so error details never carry request data into the execution record.
- 🟢 **Secret Manager pricing:** $0.06 per active version per month past 6 free per billing account, and **disabled versions count as active**; only destroyed versions are free. 10,000 access operations free per month. ([Secret Manager pricing](https://cloud.google.com/secret-manager/pricing))

### Recommendation

Use one Cloud Scheduler job (cron `17 13,17,21 * * *`, UTC) that starts a Cloud Workflows execution with OAuth. The workflow reads the GitHub token from Secret Manager and POSTs to the dispatch endpoint. The token never leaves Secret Manager except inside the workflow's memory for one request. Do not put the token in a Scheduler header: it is stored unprotected in the job spec and readable by project viewers.

### Caveats

- The `cloudscheduler.googleapis.com` API must be enabled on the project (confirmed: `gcloud scheduler jobs list` on `demoo-ooclock` returned "API not enabled").
- The free tier depends on the whole billing account having 3 or fewer jobs.

## Sources
- [Cloud Scheduler pricing](https://cloud.google.com/scheduler/pricing) — per-job price, free tier scope, paused jobs billed
- [REST Resource: projects.locations.jobs](https://docs.cloud.google.com/scheduler/docs/reference/rest/v1/projects.locations.jobs) — headers behavior, attemptDeadline, retry defaults, time zone
- [gcloud scheduler jobs create http](https://docs.cloud.google.com/sdk/gcloud/reference/scheduler/jobs/create/http) — flags and defaults
- [Manage cron jobs](https://docs.cloud.google.com/scheduler/docs/creating) — location rules, App Engine only for App Engine targets
- [Create a workflow dispatch event](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) — request body, 200 response
- [Permissions required for fine-grained PATs](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens) — Actions: write
- [GitHub credential types](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/github-credential-types) — PAT expiration and auto-revocation
- [community discussion #207346](https://github.com/orgs/community/discussions/207346) — schedule delays vs. prompt dispatch runs
- [doula-cloud issue #1052](https://github.com/markgoho/doula-cloud/issues/1052) — real-world exposure of Scheduler header secrets to project viewers
- [Workflows pricing](https://cloud.google.com/workflows/pricing) — internal vs external steps, free tier
- [Free Tier features](https://docs.cloud.google.com/free/docs/free-cloud-features) — Workflows limits per billing account
- [accessString reference](https://docs.cloud.google.com/workflows/docs/reference/googleapis/secretmanager/v1/projects.secrets.versions/accessString) — secret printed in logs with log-all-calls
- [View history of execution steps](https://docs.cloud.google.com/workflows/docs/debug-steps) — Detailed history records variable values
- [http.post](https://docs.cloud.google.com/workflows/docs/reference/stdlib/http/post) — body encoding, errors, response shape
- [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing) — disabled versions billed
