# PRD: Start daily-sync from Datadog and prove it with Synthetics

**GitHub Issue**: [#152](https://github.com/wiggitywhitney/content-manager/issues/152)

**Status**: In Progress

**Priority**: High

---

## Problem Statement

Two Google products, Cloud Scheduler and Cloud Workflows, start the daily-sync runs. This repo should use Datadog products wherever possible, and Datadog Workflow Automation can do the same job.

Nothing checks the results from the outside either:
- Between 2026-12-07 and 2026-12-16, every run started 14 to 22 hours late and nothing posted.
- On 2026-12-19, 12-20, and 12-21, posts appeared on whitneylee.com but never reached Bluesky or Mastodon (#149). No monitor noticed.

## Solution Overview

1. Build two kinds of Datadog Synthetics check against the current Google trigger, so they are known to work before anything changes.
2. Add a scheduled Datadog workflow that starts `daily-sync.yml`.
3. Pause the Google job and turn the Datadog workflow on.
4. Delete the Google pieces after the checks pass for two slots in a row on the Datadog trigger (Decision 9).

## User Experience

### Before
Runs start from Google. If a run doesn't start, or a post doesn't reach a platform, Whitney finds out by looking.

### After
Runs start from Datadog. Whitney gets one email when a run doesn't start on time, and one when the day's post is missing or didn't cross-post. The run history, the checks, and the monitors are all in Datadog.

## Technical Architecture

### Check 1: the run started on time

A Synthetics API test reads GitHub's public run history, which needs no login (verified 2026-12-22):

`https://api.github.com/repos/wiggitywhitney/content-manager/actions/workflows/daily-sync.yml/runs?event=workflow_dispatch&branch=main&per_page=5`

Three copies of the test each cover one slot (13:17, 17:17, or 21:17 UTC). A copy passes when a run was created within 10 minutes after its slot (Decisions 7 and 8). The `event=workflow_dispatch` filter leaves out GitHub's own late crons, so they can't hide a missed run. Google and Datadog both start runs with `workflow_dispatch`, so the check can't tell them apart. That is why only one of them may be on at a time.

### Check 2: the day's post appeared

A Synthetics multistep API test reads three public feeds:

| Platform | URL | Date field |
|---|---|---|
| whitneylee.com | `https://whitneylee.com/feed.json` | `items[].date_published` (has a UTC offset; convert to UTC) |
| Bluesky | `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=whitneylee.com&limit=10&filter=posts_no_replies` | `feed[].post.record.createdAt`, skipping entries that have a `reason` (reposts) |
| Mastodon | `https://hachyderm.io/api/v1/accounts/109309259837205421/statuses?limit=10&exclude_replies=true&exclude_reblogs=true` | `[].created_at` |

It passes when both rules hold for the current UTC date:
- **Posted:** at least one of the three has a post.
- **Cross-posted:** if whitneylee.com has a post other than a short from the view-count scan, Bluesky and Mastodon each have one too (Decision 12).

The second rule comes from real data read on 2026-12-22. On every day from 2026-11-11 to 2026-12-06 with a whitneylee.com post, both other platforms had one the same day. On 2026-12-19, 12-20, and 12-21 neither did.

LinkedIn is not checked, because its posts can't be read without a login.

### Trigger

One Datadog workflow with a schedule trigger, a GitHub App connection, and a service account. It sends `ref: main` and `inputs: { trigger: datadog }`. `scripts/determine-slot.sh` handles `datadog` exactly as it handles `cloud-scheduler`: the UTC hour GitHub created the run (13, 17, or 21) sets the slot.

### What the Datadog docs say

| Fact | Source |
|---|---|
| "On the workflow canvas, click Add an Automated Trigger and select Schedule." | [Trigger a workflow](https://docs.datadoghq.com/actions/workflows/trigger/) |
| The API definition holds one `rruleExpression` per schedule trigger, and "each trigger type may appear at most once" in a workflow. A schedule runs only while the workflow is published. | [Create a Workflow API](https://docs.datadoghq.com/api/latest/workflow-automation/create-a-workflow/) |
| The Create a Workflow API needs the `workflows_write` permission and a registered application key. | [Create a Workflow API](https://docs.datadoghq.com/api/latest/workflow-automation/create-a-workflow/) |
| The action catalog includes "Trigger github actions workflow run". | [Integrations](https://docs.datadoghq.com/internal_developer_portal/integrations/) |
| A GitHub App connection uses the app's credentials "to request short-lived access tokens automatically". | [GitHub App Connection](https://docs.datadoghq.com/actions/connections/github_app/) |
| The service account needs `workflows_run`, `connections_resolve`, and Resolver access to the connection. | [Access and authentication](https://docs.datadoghq.com/actions/workflows/access_and_auth/) |
| JavaScript assertions can parse the response with `JSON.parse(dd.response.body)`. They can't make more HTTP requests. | [HTTP Testing](https://docs.datadoghq.com/synthetics/api_tests/http_tests/) |
| Multistep tests can extract values from one step and use them in later steps, with up to 10 steps and 10 extracted values per step. | [Multistep API Testing](https://docs.datadoghq.com/synthetics/multistep/) |
| The test definition accepts `options.scheduling` with a timezone and per-day `from` and `to` times. | [Synthetics API](https://docs.datadoghq.com/api/latest/synthetics/) |

### Not yet verified

Each item is settled in the milestone named, before anything is built on it.

| Question | Milestone | Fallback |
|---|---|---|
| ~~Can a Synthetics test have three time windows in one day?~~ No. See Decision 7. | 2 | Three copies of the test, one per slot |
| Do shared Datadog locations hit GitHub's limit of 60 anonymous requests per hour per IP? | 2 | A new GitHub token with no permissions, stored as an obfuscated Synthetics global variable. Ask Whitney first. |
| ~~Can a JavaScript assertion read values extracted in an earlier step?~~ Yes, with `dd.variable.get`. See Decision 10. | 3 | Use the extracted values in standard assertions |
| Does one recurrence rule accept `BYHOUR=13,17,21;BYMINUTE=17` in UTC? | 4 | Three workflows, one per slot |
| Does the GitHub action accept workflow inputs? | 4 | The [HTTP action](https://docs.datadoghq.com/actions/workflows/actions/) with the same GitHub connection |
| Do scheduled workflows start on time? The docs give no guarantee. | 6 | Resume the Google job and keep it |

### Files

- New: `datadog/synthetics/*.json`, `datadog/workflows/*.json`, and one script to apply each kind, following `src/apply-datadog-monitor.js` (the committed file is the source of truth, and a new ID is written back to it).
- Changed: `scripts/determine-slot.sh`, `.github/workflows/daily-sync.yml`, their tests, `.claude/CLAUDE.md`.
- Deleted in the last milestone: `cloud/dispatch-daily-sync.workflow.yaml`, `scripts/setup-cloud-scheduler.sh`, `scripts/teardown-cloud-scheduler.sh`, `tests/dispatch-workflow.test.js`, `tests/cloud-scheduler-scripts.bats`.

### Design Notes
- The feature PR created by `/prd-done` needs the `run-acceptance` label to trigger acceptance gate CI. This is handled automatically by `/prd-done` when acceptance gate tests are detected.
- Work reaches `main` in more than one PR, because GitHub reads `workflow_dispatch` inputs from the branch being run and the scheduled runs use `main`. Milestone 5 must be merged before milestone 6 starts.

## Safety Rules for Every Milestone

- Do not start a daily-sync run by any route without Whitney's approval in the current session. That includes the GitHub Actions UI or API, `gcloud scheduler jobs run`, `gcloud workflows run`, and the Run button in Datadog. Each one starts a real run that can post.
- Never have the Google job and the published Datadog workflow on at the same time.
- Never copy the shared `github-token` secret into Datadog.
- Whitney creates the GitHub App and enters its private key in Datadog herself. The key must not pass through an AI session, a file in the repo, or a command line.
- Every Synthetics message notifies only `@wiggitywhitney@gmail.com` and sits entirely inside `{{#is_alert}}`, so no recovery emails go out. This is the same rule the monitors follow.

## Working in Parallel with PRD #153

Another session may be implementing PRD #153 (`prds/153-automatic-fix-pull-requests.md`) at the same time.

- Work only in this PRD's own worktree, `.claude/worktrees/prd-152`, on branch `feature/prd-152-datadog-trigger-and-synthetics`. If `git worktree list` doesn't show it, create it from the main checkout with `git worktree add .claude/worktrees/prd-152 -b feature/prd-152-datadog-trigger-and-synthetics main`, then run `npm ci` inside it.
- Leave the main checkout on `main`. Do not edit files or switch branches there, or in the other PRD's worktree.
- Commit and push only this PRD's branch. Do not push to `main`.
- Do not use `git stash`. All worktrees share one stash list.
- Both PRDs edit `PROGRESS.md`, `.claude/CLAUDE.md`, `docs/research/datadog-dogfooding.md`, and `docs/research/index.md`, and may both edit `tests/datadog-monitors.test.js`. Change only the lines this PRD needs.
- Before opening a pull request, and again just before merging it, run `git fetch origin`, merge `origin/main` into this branch, and rerun the tests. If a conflict involves the other PRD's changes, keep both sides. If you can't, stop and ask Whitney.
- Milestone 5 must be merged to `main` in its own pull request before milestone 6 starts (see Design Notes).
- Do not write `Closes #152` in a pull request that finishes only some of the milestones.
- After a pull request that finishes only some of the milestones merges, keep the branch and worktree, merge `origin/main` into the branch, and continue. After the last one merges, run `git worktree remove .claude/worktrees/prd-152` from the main checkout, then delete the branch. `git checkout main` fails inside the worktree, because the main checkout already has `main`.

## Success Criteria

- On the Datadog trigger, the 17:17 and 21:17 UTC runs of one day are created within 10 minutes, and both checks pass (Decision 9).
- Each check has been seen to fail on bad data, not only to pass.
- No Google Cloud Scheduler job, workflow, or dispatch service account remains.
- Whitney gets no email on a normal day.

## Risks & Mitigation

| Risk | Mitigation |
|---|---|
| The queues are empty, so nothing should post and check 2 alerts anyway | Accepted. An empty queue is worth one email. The message says to check the queue first. |
| A personal post that day makes check 2 pass although the managed post failed | Accepted. The failure monitor covers failed runs. See Decision 3 for the upgrade path. |
| The trigger and the alerts are both in Datadog, so one outage could stop both | GitHub's own crons stay on as a backup, although they run hours late. |
| Two-post mode has no same-day guard, so a backup cron could double-post | Keep `TWO_POSTS_PER_DAY=false` until #143 is done. |
| The first Datadog slot doesn't fire | Resume the Google job. The midday and evening slots catch up the day's post. |

## Dependencies

- **#149** (reconnect Micro.blog cross-posting) had to be fixed before check 2 could pass. It closed on 2026-12-23, and milestone 1 confirms it.
- **PRD #145** (README refresh) documents how runs are triggered. Finish this PRD first so the README is written once.

## Decision Log

### 1. Synthetics before the move (2026-12-22)
**Decision**: Build the checks first, prove them on the Google trigger, then move the trigger and delete Google only when the checks pass.
**Rationale**: A check that already passed on a known-good setup is trustworthy evidence about the new one.
**Rejected**: Moving the trigger first and adding checks later.

### 2. No overlap, one full day of proof (2026-12-22)
**Changed by Decision 9**: the no-overlap rule stands, but the proof is two slots, not a full day.
**Decision**: Only one trigger is on at a time. The Google pieces are deleted after one full day of three on-time runs plus the day's post.
**Rationale**: The checks can't tell the two triggers apart, and Whitney doesn't want a long side-by-side trial.
**Rejected**: Running both for a week. Deleting Google after a single on-time slot.

### 3. Check 2 reads the public feeds on a schedule (2026-12-22)
**Decision**: The test looks for any post dated today.
**Rationale**: It works even when no run started at all, and it needs nothing from the workflow.
**Rejected for now**: Having `daily-sync` start the test with the exact post URL through [Continuous Testing](https://docs.datadoghq.com/continuous_testing/cicd_integrations/github_actions/). It would remove the personal-post and empty-queue problems, but it puts a Datadog application key in the workflow. Revisit if either problem actually happens.

### 4. Datadog cost is not a factor (2026-12-22)
**Decision**: Don't weigh price when choosing between Datadog options.

### 5. Built at the same time as PRD #153, in separate worktrees (2026-12-23)
**Decision**: Two sessions run at once, one per PRD, each in its own worktree and branch.
**Rationale**: This PRD waits on real daily runs, and PRD #153 can move during those waits.
**Rejected**: Sharing one checkout, because one session's branch switches and commits would disturb the other's.

### 6. Cross-posting example found for milestone 1 (2026-12-23)
**Finding**: Issue #149 closed on 2026-12-23. That day's career post reached Bluesky and Mastodon automatically after the reconnection:
- whitneylee.com: https://whitneylee.com/2026/12/23/devops-paradox-kubecon-north-america.html
- Bluesky: https://bsky.app/profile/whitneylee.com/post/3n5dnqmcjwsdr
- Mastodon: https://hachyderm.io/@wiggitywhitney/117835819069181088

**Confirmed (2026-12-23)**: The implementing session read all three posts in the public feeds. The Mastodon post's application name is `Micro.blog`, so it was sent automatically (a manual post shows `Web`). The Bluesky post has the same title and date as the whitneylee.com post.

### 7. Check 1 is three tests, one per slot (2026-12-23)
**Decision**: Use `run-on-time-morning.json`, `run-on-time-midday.json`, and `run-on-time-evening.json`, with the same assertion code and different times. Each runs every 5 minutes in a 30-minute UTC window that starts 10 minutes after its slot.
**Rationale**: Datadog accepts at most 7 timeframes per test, so a daily test gets one window a day. The API returned 400 for three windows a day.
**Impact**: Wherever this PRD says "both checks", check 1 means all three tests.

### 8. Check 1 alerts only when two locations fail for 10 minutes (2026-12-23)
**Decision**: Run each test from `aws:us-east-2` and `aws:ca-central-1`, and alert only when both fail for 10 minutes.
**Rationale**: GitHub counts its 60 anonymous requests per hour by IP address, and Datadog's locations share addresses with other customers. A missed run fails everywhere, but a rate limit usually affects one address. One sample showed 49 to 53 requests left, so no GitHub token is needed now.
**Rejected**: One location, because a single rate-limited address could send a false alert.

### 9. Shorter waits before moving on (2026-12-23)
**Decision**: No milestone waits a full day.
- Check 1 is proven by one scheduled pass, plus the deliberate failure already recorded.
- The cutover happens in the afternoon, after the Google-started morning run has posted. The 17:17 and 21:17 UTC slots of that day prove the Datadog trigger.
- Google is deleted once both slots have an on-time run that succeeded. A run that starts on time and then fails passes check 1, so the conclusion is checked separately.

**Rationale**: The checks watch every slot and send an email when one is missed, so nobody has to wait and watch. All three slots share one schedule. Switching after the day's post is out also means the first two Datadog runs should find it and skip, so there is little chance of an extra post.
**Accepted risk**: Google is gone before Datadog has started a morning run. If that run is missed, check 1 emails about 20 minutes after the slot, and the midday run catches up the post.
**Rejected**: Three slots in a row for check 1, and one full UTC day for the cutover. Both block work without adding much evidence.
**Owner**: Whitney

### 10. Check 2 judges all three feeds in its last step (2026-12-23)
**Decision**: The whitneylee.com and Bluesky steps only save whether they have a post today. The Mastodon step compares all three, so one message names every platform that is missing the post.
**Rejected**: An assertion in each step, because the test stops at the first failure and would name only one platform.

### 11. Every check emails again each day it keeps failing (2026-12-23)
**Decision**: Set `monitor_options.renotify_interval` to 1440 minutes on all four tests.
**Rationale**: A test that fails today stays in Alert until its window opens tomorrow. Without a repeat, failures on 2026-12-19, 12-20, and 12-21 would have sent one email, not three. A pass at the start of the next window clears the alert before the repeat is due.

### 12. Shorts from the view-count scan don't need a cross-post (2026-12-23)
**Decision**: A whitneylee.com post with an uploaded video (`<video` in its feed HTML) counts as the day's post, but check 2 doesn't expect it on Bluesky or Mastodon.
**Rationale**: `scanAndPostShorts()` turns cross-posting off for these shorts, so a day with only a short would have sent a false alert. The one short the scan had posted by 2026-12-23 (2026-10-26) is the only post in the feed with that tag.

## Milestones

- [x] **1. Cross-posting confirmed working**: Read issue #149. If it is still open, stop and tell Whitney this PRD is waiting on it. If it is closed, run the three feed URLs from Check 2 and confirm that a whitneylee.com post made after the reconnection has a same-day post on Bluesky and on Mastodon. Record the date and the three post links in the Decision Log.
  - Done when: the Decision Log holds one real cross-posted example.

- [x] **2. Check 1 live: the run started on time**: Read `src/apply-datadog-monitor.js` and `tests/datadog-monitors.test.js` first and follow their pattern. Run `/research Datadog Synthetics API test definition: options.scheduling with several timeframes per day, tick_every, and JavaScript assertions that use the current time` and include its full output. Then:
  - Write failing tests for a definition file in `datadog/synthetics/`. They cover the message rules in Safety Rules, and they run the assertion code against saved GitHub responses for an on-time run, a run 11 minutes late, no run, and an empty list.
  - Write the definition and the apply script. Each test runs only in a window that starts 10 minutes after its slot (three tests, per Decision 7).
  - Ask Whitney to confirm that the application key may write Synthetics tests, if the API returns 403.
  - Done when: one of the live tests has passed on its schedule on the Google trigger (Decision 9), and it has failed at least once on purpose (for example, a temporary copy with notifications removed that expects a slot at an hour with no run; delete the copy afterward). Record whether any result showed a GitHub rate limit (status 403 or 429).
  - Progress (2026-12-23):
    - [x] Tests, definitions, and `src/apply-datadog-synthetic.js` written. The application key can write Synthetics tests.
    - [x] Live tests created: morning `kcp-hj7-uyt`, midday `6xx-t9j-ur3`, evening `tuh-99q-vkp`. The morning test passed on demand from both locations against the real 13:17 run.
    - [x] Failed on purpose: a temporary copy expecting a 14:05 UTC run started at 14:16:00, when its window opened, and failed at both locations four times in a row. Its monitor went to Alert. The copy is deleted.
    - [x] No rate limit so far: every request returned 200.
    - [x] One scheduled pass (Decision 9): all three tests passed every scheduled result in their first window, 14 of 14 each (midday and evening on 2026-12-23, morning on 2026-12-24). Every request returned 200, so no 403 or 429.
    - To read results: `GET https://api.datadoghq.com/api/v1/synthetics/tests/<public_id>/results` with the two keys from `.vals.yaml`. On a single result (`/results/<result_id>`), `result.passed` says whether it passed, and `run_type` 0 means it ran on schedule. Don't use `status`: 0 there means "not alerting", which a failed run can also have. The monitors show `No Data` even though every result passed, so don't use the monitor state as proof that a test ran.

- [x] **3. Check 2 live: the day's post appeared**: Before starting, read [Research: Datadog Synthetics API Test Definition](../docs/research/datadog-synthetics-api-test-definition.md). Step 0: Read the Decision Log entry from milestone 1. It must exist before this milestone begins — milestone 1 gates this milestone. Build the multistep test described in Check 2, with tests first. The tests run both rules against saved feed responses for: a normal day, a day with no post, a whitneylee.com post missing from Bluesky, a social-only day with no whitneylee.com post, a day whose only Bluesky entry is a repost, and a post whose UTC date differs from its local date. For the real December data, request more history than the live test does (`limit=100` on Bluesky, `limit=40` on Mastodon) and save it as a test fixture in the first session, because older posts drop out of these feeds. Keep only post dates and the repost marker in the fixture. Saved on 2026-12-23 as `tests/fixtures/synthetics/public-feeds-2026-12-23.json`; it reaches back to 2026-10-26 on all three platforms. If a day is already out of reach, build it from the dates in Check 2. Schedule the test once the evening run has had time to finish and before midnight UTC (start with 22:15 to 23:45). The alert message names the platform that is missing the post and says to check whether the queues are empty.
  - Completed 2026-12-23: test `gxt-b69-xh3` passed on demand from both locations on that day's real posts. A temporary copy that judged 2026-12-20 instead of the current day failed on the live feeds, named Bluesky and Mastodon, and went to Alert. The copy is deleted. The live test also passed all 14 results in its first scheduled window on 2026-12-23.
  - Known from the saved data (2026-12-23): both rules behave as intended on real days. The posted rule fails on 2026-12-07 to 12-15, and the cross-posted rule fails on 12-19 to 12-21. The posted rule also fails on nine days from 2026-11-21 to 12-04, when most runs started late or failed. On 2026-12-04 only LinkedIn got the post, which this check can't see. No pending queue group was LinkedIn-only on 2026-12-23.
  - Done when: the live test has passed on one normal day, and the rules fail against the real feed data from 2026-12-19 to 2026-12-21.

- [ ] **4. Datadog workflow built, not published**: Run `/research Datadog Workflow Automation: does the schedule trigger accept an RRULE with BYHOUR=13,17,21 and BYMINUTE=17 in UTC, and does the "Trigger github actions workflow run" action accept workflow_dispatch inputs` and include its full output. Record both answers in the Decision Log. Then give Whitney one step at a time to:
  1. Create a GitHub App installed only on `content-manager`, with Actions: Read and write.
  2. Create the GitHub App connection in Datadog.
  3. Create the service account with the permissions listed in the docs table.
  4. Register the application key for the Workflow Automation API and confirm that it has `workflows_write` ([Actions API access](https://docs.datadoghq.com/account_management/api-app-keys/#actions-api-access)). Do this step first, because testing the schedule needs it. Whitney turns on Actions API Access for the `commit-story` key in Datadog's Application Keys page. The Datadog MCP server has no operation for it. On 2026-12-24 the API still returned 403, `actions API access is not enabled on this application key`.

  Create a separate GitHub App for this milestone:
  - Do not reuse the CI Visibility GitHub App ("Datadog Official"), and do not accept its pending "new permissions" request. The PRD #153 session read its GitHub installation page on 2026-12-24: it is installed on all of Whitney's repositories and already has Actions: Write. Whitney decided to leave it as it is, because it almost certainly supplies the data and logs that the daily-sync failure monitor uses. With that permission, [Automatic Job Retries](https://docs.datadoghq.com/continuous_integration/pipelines/automatic_retries/) could re-run a job that can post, so it must stay off for this repo. On 2026-12-24 that session read the org's CI/CD Optimization settings: disabled, "Default: Off", 0 rules. It did not open the content-manager panel on the Repository-specific tab. Check both again before milestone 6.
  - Do not reuse or change `datadog-bits-content-manager`. It belongs to PRD #153 and has no Actions access.
  - If Whitney uses Datadog's custom app form, ask Whitney to check the permissions on GitHub before installing. Choosing "Personal" resets every permission to the defaults, and the form adds Members: Write without showing it.

  Write the workflow definition in `datadog/workflows/` with `published: false`, and its apply script, with tests first. The tests assert the three slot times, `ref: main`, `trigger: datadog`, and the service account identity.
  - Done when: the workflow exists in Datadog, unpublished, and matches the committed file.

- [x] **5. daily-sync accepts the Datadog trigger**: Write failing tests in `tests/determine-slot.bats` and `tests/daily-sync-workflow.test.js`, then add `datadog` beside `cloud-scheduler` in `scripts/determine-slot.sh` and in the `trigger` options in `daily-sync.yml`. Keep `cloud-scheduler` working, because Google is still the live trigger. Search for other uses with `grep -rn "cloud-scheduler" src scripts tests .github`.
  - Completed 2026-12-23: merged in pull request #158. The next Google-started run, [51440143130](https://github.com/wiggitywhitney/content-manager/actions/runs/51440143130), was created at 21:17:03 UTC with `trigger=cloud-scheduler`, resolved to the evening slot, and succeeded.
  - Done when: the change is merged to `main` and the next Google-started run still succeeds.

- [ ] **6. Cutover**: Step 0: Read the Decision Log entries from milestone 4. They must exist before this milestone begins — milestone 4 gates this milestone. Confirm milestones 2, 3, and 5 are done. Check 1 is three tests (Decision 7). Confirm that all three are live and none is alerting. List the commands for Whitney and get approval before running them. Do the cutover between the end of the 13:17 UTC run and 17:00 UTC, on a day when a managed post has already gone out (Decision 9). If none has, wait for a day when one has, because the first Datadog run would post. Then:
  1. Pause Google: `gcloud scheduler jobs pause content-manager-daily-sync --location=us-central1 --project=demoo-ooclock`
  2. Confirm its state is `PAUSED`.
  3. Set `published: true` in the workflow definition and apply it.

  Check the 17:17 and 21:17 UTC slots of the same day with `gh run list --workflow daily-sync.yml --event workflow_dispatch --limit 5 --json createdAt,conclusion,url`. A later session can do this, because the run history and test results are kept. If any slot has no run within 10 minutes, or either run fails, unpublish the Datadog workflow, resume the Google job (`gcloud scheduler jobs resume` with the same flags), and record what happened in the Decision Log.
  - Done when: the Decision Log holds the two run links, creation times, and `success` conclusions, the midday and evening tests of check 1 passed on schedule, and check 2 passed that day.

- [ ] **7. Google removed and docs updated**: Step 0: Read the cutover entry in the Decision Log. It must show two on-time, successful runs and both checks passing before this milestone begins (Decision 9) — milestone 6 gates this milestone. Get Whitney's approval, then run `scripts/teardown-cloud-scheduler.sh`. Confirm the job, workflow, and service account are gone. Keep the `github-token` secret, because other repos use it. Then:
  - Delete the files listed under Files, and remove `cloud-scheduler` from `determine-slot.sh`, `daily-sync.yml`, and the tests.
  - In `.claude/CLAUDE.md`, replace the Cloud Scheduler trigger section with the Datadog trigger, and add the two checks to Monitoring. Include how to check, apply, and remove each piece.
  - Add `scripts/teardown-datadog-trigger.sh`, which deletes the workflow and every Synthetics test (three for check 1, plus check 2; Decision 7) by the IDs in the committed files, with a bats test. Do not run it.
  - Update the trigger descriptions in PRD #145, PRD #125, and issue #143.
  - Record the result of the first morning run that Datadog starts (Decision 9). This does not block the other steps.
  - Update `docs/research/datadog-dogfooding.md` with what was learned, and `PROGRESS.md`.
  - Done when: `grep -rniE "cloud.scheduler|cloud.workflows" --exclude-dir=node_modules --exclude-dir=.git .` finds only history (research files, `PROGRESS.md`, journals, finished PRDs, and this PRD), and all test suites pass.
