# Content Manager

Content manager for Whitney Lee's content publishing workflow. Syncs career content from a Google Sheet to Micro.blog, and posts social content directly to LinkedIn, Bluesky, Mastodon, and micro.blog from a Social Posts Queue tab in the staged spreadsheet.

## Key Spreadsheets

| Spreadsheet | ID | Purpose |
|-------------|-----|---------|
| **Live Production** | `1E10fSvDbcDdtNNtDQ9QtydUXSBZH2znY6ztIxT4fwVs` | Syncs to whitneylee.com via daily GitHub Action |
| **Staged** | `1eatUotHm4YOin1_rsqRSb71wY4S-lh5SsGInJVznBts` | Staging area for new content before going live |
| **Social Posts Queue** | (stored as `SOCIAL_POSTS_SHEET_ID` secret) | Pending social posts for LinkedIn, Bluesky, Mastodon — run `src/create-social-posts-sheet.js` to provision |

Service account email: `content-manager-sheets@demoo-ooclock.iam.gserviceaccount.com`

## Post Type Taxonomy

Whitney publishes three distinct types of posts. This system manages the first two.

| Type | Managed by | Destination | Cadence |
|---|---|---|---|
| **Career posts** | `sync-content.js` (this repo) | Micro.blog → syndicates to Bluesky, Mastodon, LinkedIn | When new career content is ready (podcasts, talks, videos) |
| **Social posts** | `post-social-content.js` (this repo) | LinkedIn, Bluesky, Mastodon, micro.blog directly | Scheduled via Social Posts Queue tab |
| **Personal posts** | Whitney manually, via Micro.blog UI | Micro.blog → syndicates to Bluesky, Mastodon, LinkedIn | Ad hoc |

**Daily limit**: one managed post per day collectively when `TWO_POSTS_PER_DAY=false` (default) — career, social, or micro.blog-only, never more than one. The workflow runs three crons a day: morning (13:17 UTC = 8:17am CDT), midday (17:17 UTC = 12:17pm CDT), and evening (21:17 UTC = 4:17pm CDT). In single-post mode the midday and evening runs exist only to catch up a dropped or late morning run (see **Catch-up runs** below). When `TWO_POSTS_PER_DAY=true`, up to two managed posts per day: one social in the morning cron and one career in the evening cron; the midday run skips. The crons run at :17 rather than on the hour because GitHub delays scheduled runs most at the top of the hour, and scheduled runs still start hours late. Personal posts are always exempt — they can appear on the same day as a managed post.

**Priority**: date parity with three-tier fallback (single-post mode only). Odd days = career priority; even days = social priority.

- **Tier 1 (priority type)**: Career on odd days, social on even days. If the priority type posts, the day is done.
- **Tier 2 (fallback type)**: If the priority type has nothing to post, the other type posts instead.
- **Tier 3 (micro.blog-only)**: If both career and social have nothing to post for this run, the oldest pending micro.blog-only row dispatches. Micro.blog posts cross-post to LinkedIn, Bluesky, and Mastodon via micro.blog's feed-based syndication — only post here when both other tiers are empty.

**Catch-up runs** (single-post mode): every run, whichever cron triggered it, first checks whether a career, social, or micro.blog-only queue post already went out today. If one did, the run skips. If not, it runs as the morning slot. The morning run normally posts, and the midday and evening runs catch up the day when GitHub drops or delays the morning run. Because the morning run checks too, a morning run delayed past a midday or evening catch-up posts nothing. `src/evening-catch-up.js` makes the call with strict posted-today checks that fail the run on error rather than risk a second post. A run skips when it started after 00:00 UTC, detected as starting before its own slot's scheduled UTC hour, since the posted-today checks use UTC dates. A short posted by the view-count scan (`scanAndPostShorts()`) counts as the day's managed post: the scan writes its UTC date to Column Q of the Social Posts Queue, and the posted-today check reads it. Overlapping runs queue (`cancel-in-progress: false`) instead of cancelling an in-progress post.

**Cloud Scheduler trigger**: GitHub creates scheduled runs hours late. From 2026-12-07 to 2026-12-16 every run started 14 to 22 hours late and skipped. So Cloud Scheduler starts each slot on time: it starts a Cloud Workflows execution, and the workflow calls the GitHub workflow's `workflow_dispatch` endpoint with input `trigger=cloud-scheduler`. Dispatched runs start within seconds.
- Pieces, all in project `demoo-ooclock`, location `us-central1`: Scheduler job `content-manager-daily-sync` (cron `17 13,17,21 * * *` UTC), workflow `content-manager-dispatch` (definition in `cloud/dispatch-daily-sync.workflow.yaml`), and service account `content-manager-dispatch@demoo-ooclock.iam.gserviceaccount.com`. The service account can read only the token secret and start workflow executions. Everything fits the free tiers.
- Slot: the `Determine slot` step runs `scripts/determine-slot.sh` once per run. Cron runs use `github.event.schedule`. Scheduler runs use the UTC hour GitHub created the run (13 morning, 17 midday, 21 evening), read from the Actions API (runs with `trigger=datadog` work the same way; nothing sends it yet), so a run that waits in the queue or is re-run keeps its slot. Any other hour fails the run. Manual runs from the Actions UI are `manual`.
- GitHub's three crons stay in place as a backup. In single-post mode a duplicate run is safe because of the posted-today check and the queued concurrency above. In two-post mode (`TWO_POSTS_PER_DAY=true`) it is not: the posted-today check doesn't run, so a scheduler run and an on-time cron run in the same slot can each post. Add a same-day guard for two-post mode before turning it on.
- Token: the shared `github-token` secret in Secret Manager (a fine-grained GitHub token that other repos also use; it must keep Actions: write on this repo). The workflow reads it at run time and holds it in memory for one request. **Never copy the token anywhere else**: not into a Scheduler header (Scheduler stores headers unprotected in the job spec), not into a gcloud flag (gcloud writes flags to `~/.config/gcloud/logs`), and not into a file on the laptop.
- **Keep the workflow's call logging at `log-none` and execution history at `execution-history-basic`.** Call logging prints connector secrets in plain text, and detailed history records variable values. `scripts/setup-cloud-scheduler.sh` sets both, and each scheduled execution also sends `callLogLevel: LOG_NONE`. Never run the workflow by hand with `--call-log-level=log-all-calls` or detailed history.
- Apply or update: `scripts/setup-cloud-scheduler.sh`. Remove: `scripts/teardown-cloud-scheduler.sh` (deletes the job, workflow, IAM bindings, and service account, and leaves the secret).
- When rotating `github-token`, run in your own terminal: `pbpaste | gcloud secrets versions add github-token --data-file=- --project=demoo-ooclock && pbcopy < /dev/null`. The workflow reads `latest`, so no redeploy is needed. A replacement token needs Actions: write on content-manager, or the scheduled dispatch fails with 403.
- Do not run `gcloud scheduler jobs run content-manager-daily-sync` or `gcloud workflows run content-manager-dispatch` without Whitney's approval: each dispatches a real run that can post to social platforms.
- To check the job: `gcloud scheduler jobs describe content-manager-daily-sync --location=us-central1 --project=demoo-ooclock --format="value(state,schedule,lastAttemptTime,status)"`. An empty `status` means the last execution started. To check whether the dispatch itself succeeded: `gcloud workflows executions list content-manager-dispatch --location=us-central1 --project=demoo-ooclock --limit=5 --format="table(name.basename(),state,startTime)"`. A `FAILED` execution's error says `GitHub dispatch failed with status N`; 401 or 403 means GitHub rejected the token, so rotate it as above. Dispatched runs appear in the Actions tab with event `workflow_dispatch`.

**Two-post mode** (`TWO_POSTS_PER_DAY=true`): morning slot dispatches social only; evening slot dispatches career only — no day-parity logic. The career-posted-today gate is bypassed so career can post even if a social post already ran that morning. If the career queue is empty when the evening slot runs, the evening slot falls back to dispatching social instead. The workflow passes `IS_MORNING_SLOT` to `post-social-content.js` so it can detect the evening slot and bypass the social-already-posted guard for this fallback.

**Social queue dispatch**: On each run, finds the oldest pending row by row order (not by date). If that row has a Group ID in Column N, posts all pending rows sharing that Group ID in the same run — one post per platform, same day. Rows with no Group ID post individually. After posting, today's date is written to Column G.

**Cross-repo relationship — Social Posts Queue**: This queue is a shared contract between two repos.
- **Producer**: Journal repo's `/write-social-posts` skill writes rows here.
- **Consumer**: `src/post-social-content.js` in this repo reads and posts them.
- **Runtime instructions for the skill**: live in the **Social Instructions** spreadsheet tab (`1eatUotHm4YOin1_rsqRSb71wY4S-lh5SsGInJVznBts`, gid=444239135) — the skill reads this tab on every run.
- **Written schema reference**: `Journal/docs/social-posts-queue.md`.
- **When schema changes** (new column, new behavior): update all three — the Social Instructions tab, `Journal/docs/social-posts-queue.md`, and `src/post-social-content.js`.
- **Do NOT edit** `Journal/.claude/skills/write-social-posts/SKILL.md` directly. When a schema or behavioral change requires the skill to act differently, tell Whitney what needs to change and why so she can relay the instructions to the Journal repo's Claude Code instance.

## Content Sources to Monitor

1. **YouTube - wiggitywhitney channel** (`UCaGYZkSCN3MPwqRpt24KBKA`)
   - 🌩️ Thunder playlist: `PLBexUsYDijawXI7x707H1YDdNT2vi98e_` (short-form edited videos)
   - ⚡️ Enlightning playlist: `PLBexUsYDijaz09nH8BVPmPio_16V115i4` (full-length livestreams)

2. **Software Defined Interviews** - https://www.softwaredefinedinterviews.com/
   - Podcast episodes hosted by Whitney

## Scanning for New Content

When the user asks to scan for new content or update the staged spreadsheet:

### Option 1: Run the script
```bash
vals exec -f .vals.yaml -- node src/scan-new-content.js
```

Add `--dry-run` to preview without making changes.

### Option 2: Manual scan (if script has issues)

1. **Check YouTube Thunder playlist** using MCP tools:
   ```text
   mcp__youtube__getPlaylistVideos with playlistId: PLBexUsYDijawXI7x707H1YDdNT2vi98e_
   ```

2. **Check SDI website** using WebFetch:
   ```text
   WebFetch https://www.softwaredefinedinterviews.com/ - extract episode numbers, titles, dates
   ```

3. **Read staged spreadsheet** to see what's already there:
   ```bash
   vals exec -f .vals.yaml -- node -e '...'
   ```

4. **Add missing items** to the staged spreadsheet (service account has Editor access)

### Spreadsheet Row Format

| Column | Field | Example |
|--------|-------|---------|
| A | Name | Making GenAI Observable with OpenTelemetry |
| B | Type | Video, Podcast, Guest, Presentation, Blog |
| C | Show | 🌩️ Thunder, Software Defined Interviews, etc. |
| D | Date | 01/15/2026 (MM/DD/YYYY) |
| E | Location | (optional) |
| F | Confirmed | KEYNOTE (if applicable) |
| G | Link | https://youtu.be/RNaa_48LWBY |

### URL Formats
- YouTube: `https://youtu.be/{videoId}` (short form preferred)
- SDI: `https://www.softwaredefinedinterviews.com/{episodeNumber}`

## Development Setup

Run any script with secrets injected:
```bash
vals exec -f .vals.yaml -- node src/<script>.js
```

Or use the npm scripts (they wrap `vals exec` automatically):
```bash
npm run sync:test     # dry-run sync with DEBUG logging
npm run sync          # also a dry run locally (CI runs sync-content.js directly with DRY_RUN=false)
npm run check-posts   # check Micro.blog post state
```

## Social Posting Safety

**`post-social-content.js` makes irreversible API calls. Never run it without explicit dry-run verification.**

`DRY_RUN=true` must be set **inside** the `vals exec` subprocess — setting it as a prefix to `vals exec` silently strips it and the script runs live:

```bash
# CORRECT — DRY_RUN is inside vals exec scope
vals exec -i -f .vals.yaml -- bash -c 'DRY_RUN=true node src/post-social-content.js'

# WRONG — vals exec strips DRY_RUN, posts go live
DRY_RUN=true vals exec -f .vals.yaml -- node src/post-social-content.js
```

Do not run `post-social-content.js` live (without `DRY_RUN=true`) without Whitney's explicit approval. The same rule applies to any other script that writes to social platforms.

## Monitoring

The `daily-sync` job sends two Datadog gauges on every run that reaches the `Determine post priority` step, whether the run then posts, skips, or fails:

| Metric | Sent by | Value |
|---|---|---|
| `content_manager.daily_sync.heartbeat` | `src/daily-sync-heartbeat.js` (`Emit daily-sync heartbeat metric` step) | `1`, tagged `service:content-manager` and `slot:<morning\|midday\|evening\|manual>` |
| `content_manager.linkedin.token_days_until_expiry` | `checkTokenExpiry` in `src/post-linkedin.js` (`Emit LinkedIn token expiry metric` step) | Days until the LinkedIn token expires |

Both skip sending when `DD_API_KEY` is unset, and a failed Datadog request only logs a warning. `DD_API_KEY` comes from the `Read credentials from GSM` step, which exports it before reading the LinkedIn secrets. The token metric step fails the run when `LINKEDIN_TOKEN_EXPIRES_AT` is missing or not a millisecond timestamp, because the token monitor does not alert on missing data. The `daily-sync failure` monitor and GitHub's failed-run email report a broken expiry secret, and later steps, including the heartbeat, still run.

Three monitors cover the workflow, and each has one job:

| Monitor | Definition | Alerts when |
|---|---|---|
| `content-manager: daily-sync failure` (ID 295791529) | `datadog/monitors/daily-sync-failure.json` | A `Daily Content Sync` job failed and its forwarded GitHub Actions logs (`source:github`) contain error lines. The email links to the failed job and attaches up to 10 matching log lines. |
| `content-manager: daily-sync liveness` (ID 332471567) | `datadog/monitors/daily-sync-liveness.json` | No heartbeat for 26 hours (`no_data_timeframe: 1560`): GitHub dropped or delayed the scheduled runs, or every run failed before the priority step |
| `content-manager: LinkedIn token expired` (ID 295791590) | `datadog/monitors/linkedin-token-expiry.json` | The token has expired. It repeats once a day until the token is refreshed, gives no advance warning, and does not alert on missing data. |

Rules for every monitor definition (`tests/datadog-monitors.test.js` checks them):
- Notify only `@wiggitywhitney@gmail.com`.
- Send no "Recovered" emails. Put the whole message, recipient included, inside one conditional block (`{{#is_alert}}` or `{{#is_no_data}}`). Datadog emails any recipient outside a block on every state change, including recovery.
- Keep the token threshold at `< 0`, not `<= 0`. The metric is rounded down, so 0 means the token still has up to 24 hours left.
- Do not replace the failure monitor's attached log lines (`enable_logs_sample`) with `{{log.message}}`. That variable shows only the newest matching line, which is the generic `Process completed with exit code 1`.

The committed JSON files are the source of truth. Edit the file, then apply it:

```bash
vals exec -i -f .vals.yaml -- node src/apply-datadog-monitor.js datadog/monitors/<name>.json
```

A file with an `id` updates that monitor. A file without one creates the monitor and writes the new `id` back into the file, so commit the file afterward. Changes made in the Datadog UI are overwritten by the next apply, so copy them into the file.

### Outside checks (Datadog Synthetics)

Four Synthetics tests check the results from outside. They read public pages only and never start a run.

| Definition in `datadog/synthetics/` | Runs every day (UTC) | Alerts when |
|---|---|---|
| `run-on-time-morning.json`, `run-on-time-midday.json`, `run-on-time-evening.json` | 30-minute window starting 10 minutes after the slot | No `workflow_dispatch` run on `main` was created within 10 minutes after the slot |
| `post-appeared.json` | 22:15 to 23:45 | No post dated today on whitneylee.com, Bluesky, or Mastodon, or a whitneylee.com post is missing from Bluesky or Mastodon. Shorts from the view-count scan don't need a cross-post. |

- `tests/datadog-synthetics.test.js` runs the assertion code against saved data. The message rules for monitors apply here too.
- Edit the file, then apply it: `vals exec -i -f .vals.yaml -- node src/apply-datadog-synthetic.js datadog/synthetics/<name>.json`. A file without a `public_id` creates the test and gets the new `public_id` written back.
- Do not run a `run-on-time` test by hand before its slot has passed that day, or `post-appeared` before the day's post is out. The test fails and can send an email.
- `post-appeared` can't see LinkedIn.

## Secrets Management

Secrets are stored in Google Secret Manager (project: `demoo-ooclock`) and injected locally via [vals](https://github.com/helmfile/vals). Install: `brew install vals`.

### Secrets currently in GSM

| GSM secret name | Env var | Used by |
|---|---|---|
| `content_manager_service_account` | `GOOGLE_SERVICE_ACCOUNT_JSON` | all scripts |
| `microblog-content-manager` | `MICROBLOG_APP_TOKEN` | sync-content.js |
| `marsedit_token` | `MICROBLOG_XMLRPC_TOKEN` | sync-content.js, update-page-visibility.js |
| `bluesky_password` | `BLUESKY_PASSWORD` | sync-content.js (cross-post check) |
| `LinkedIn_Client_ID` | `LINKEDIN_CLIENT_ID` | linkedin-oauth-setup.js |
| `LinkedIn_Client_Secret` | `LINKEDIN_CLIENT_SECRET` | linkedin-oauth-setup.js |

### Secrets that still need to be created in GSM

Run `linkedin-oauth-setup.js` to auto-create the LinkedIn tokens. Create the others manually:

```bash
# Bluesky handle (e.g. wiggitywhitney.bsky.social)
echo -n "YOUR_BLUESKY_HANDLE" | gcloud secrets create bluesky_handle \
  --data-file=- --replication-policy=automatic --project=demoo-ooclock

# Bluesky app password for direct posting (Settings > App Passwords in Bluesky)
echo -n "YOUR_APP_PASSWORD" | gcloud secrets create bluesky_app_password \
  --data-file=- --replication-policy=automatic --project=demoo-ooclock

# Mastodon access token (from your instance's Settings > Development)
echo -n "YOUR_MASTODON_TOKEN" | gcloud secrets create mastodon_access_token \
  --data-file=- --replication-policy=automatic --project=demoo-ooclock

# Mastodon instance URL (e.g. https://hachyderm.io)
echo -n "YOUR_INSTANCE_URL" | gcloud secrets create mastodon_instance_url \
  --data-file=- --replication-policy=automatic --project=demoo-ooclock

# Social posts sheet ID (the Google Sheet ID for the social posts queue)
echo -n "YOUR_SHEET_ID" | gcloud secrets create social_posts_sheet_id \
  --data-file=- --replication-policy=automatic --project=demoo-ooclock
```

After creating each secret, uncomment its entry in `.vals.yaml`.

## Library Gotchas

- masto.js: @.claude/rules/masto-js-gotchas.md
- LinkedIn REST API: @.claude/rules/linkedin-api-gotchas.md

<!-- Code guidelines (no PRD references) and git workflow enforced globally via ~/.claude/CLAUDE.md -->
