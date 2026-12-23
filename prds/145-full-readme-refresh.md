# PRD: Full README Refresh

**GitHub Issue**: [#145](https://github.com/wiggitywhitney/content-manager/issues/145)

**Status**: Not Started

**Priority**: Medium

---

## Problem Statement

`README.md` and `docs/development-setup.md` describe an older version of this system. Anyone who reads them, Whitney, a visitor to the public repo, or an AI session, gets a wrong picture of how posting works.

Known stale or missing content, found on 2026-12-17 (not exhaustive; Milestone 1 builds the full list):

- **Schedule**: `README.md` says sync runs "weekdays at 16:15 UTC (11:15 am CDT / 10:15 am CST, Mon-Fri) via GitHub Actions" (lines 12, 25, 85). Runs now start every day at 13:17, 17:17, and 21:17 UTC from Cloud Scheduler, which starts a Cloud Workflows execution that dispatches the GitHub workflow. GitHub's own crons remain as a backup.
- **Scope**: `README.md` describes only the Micro.blog career sync. It omits social posting from the Social Posts Queue tab to LinkedIn, Bluesky, Mastodon, and micro.blog, which is most of what the system does now, and the producer/consumer relationship with the Journal repo's `/write-social-posts` skill.
- **Posting rules**: "max 1 post/day across Micro.blog + Bluesky" predates the current logic: one managed post per day across career, social, and micro.blog-only posts, chosen by day parity with a three-tier fallback, plus catch-up runs and an optional two-posts-per-day mode.
- **Secrets**: the "Required secrets" list is missing LinkedIn, Mastodon, Datadog, and others, and doesn't explain that the daily-sync job reads some credentials (LinkedIn, `DD_API_KEY`) from Google Secret Manager at run time, while others are GitHub Actions secrets. `docs/development-setup.md` line 166 says secrets are injected only via GitHub Actions secrets.
- **Monitoring**: no mention of the Datadog heartbeat and LinkedIn token-expiry metrics or their monitors.
- **Project structure**: lists three source files and a PRD that may no longer exist; there are many more scripts in `src/`, plus `scripts/`, `cloud/`, `datadog/monitors/`, and `tests/`.

## Solution Overview

Rewrite `README.md` and refresh `docs/development-setup.md` so they describe the system as it runs today and agree with each other. Every factual claim is checked against the code, and every documented command is run with `/write-docs` (which executes commands and captures real output) before it goes in. `.claude/CLAUDE.md` remains the detailed source for AI sessions; the README explains what the system does and how it runs, and links to deeper docs instead of copying them.

## User Experience

### Before
A reader of the README believes the system syncs Micro.blog posts on weekdays at 16:15 UTC from GitHub Actions. They don't learn that it posts to four social platforms, how it decides what to post each day, how runs are triggered, or how to set up or monitor it.

### After
A reader learns, in this order: what the system posts and where; how it decides what goes out each day; how runs are triggered and why (Cloud Scheduler instead of GitHub's late cron); how to set it up locally and in Google Cloud; how it's monitored; and where to find deeper detail. `docs/development-setup.md` covers local development and agrees with the README.

## Technical Architecture

Documentation only. No code changes.

- **Files in scope**: `README.md`, `docs/development-setup.md`.
- **Sources of truth to check claims against**: `.github/workflows/daily-sync.yml`, `scripts/` (including `determine-slot.sh`, `setup-cloud-scheduler.sh`, `teardown-cloud-scheduler.sh`), `cloud/dispatch-daily-sync.workflow.yaml`, `src/` (notably `sync-content.js`, `post-social-content.js`, `social-posts-queue.js`, `evening-catch-up.js`, `post-linkedin.js`, `daily-sync-heartbeat.js`), `datadog/monitors/`, `.vals.yaml`, `package.json` scripts, and `.claude/CLAUDE.md`.
- **Out of scope**: editing `.claude/CLAUDE.md` (except to fix a factual error found while verifying, which must be called out in the PR), and any code change. If verification finds a code bug, file an issue instead of fixing it here.

### Design Notes
- The feature PR created by `/prd-done` needs the `run-acceptance` label to trigger acceptance gate CI. This is handled automatically by `/prd-done` when acceptance gate tests are detected.

## Success Criteria

- Every factual claim in both files traces to a source file or to captured command output.
- Every command shown in both files was run during this work, and its documented output matches what it actually printed.
- No secret value appears anywhere in either file or in captured output.
- `README.md` and `docs/development-setup.md` don't contradict each other or `.claude/CLAUDE.md`.
- Whitney reviews and approves the structure (Milestone 2) and the final text.

## Risks & Mitigation

| Risk | Mitigation |
|---|---|
| A captured command prints a secret (for example `gcloud scheduler jobs describe` without `--format`, or `vals eval`) | Only run commands that print no secret values; use the `--format` filters documented in `.claude/CLAUDE.md`. Never run `post-social-content.js` without `DRY_RUN=true` inside the `vals exec` subprocess. |
| A documented command posts to social platforms | Do not run `post-social-content.js` live, `gcloud scheduler jobs run`, or `gcloud workflows run`. Show those commands as text only, with a note, and do not capture their output. |
| The README duplicates `.claude/CLAUDE.md` and the two drift apart | Link to `.claude/CLAUDE.md` for operational detail instead of copying it (Decision 1). |
| The system changes again during the work (for example #143 or PRD #125) | Re-run the Milestone 1 inventory against `main` before Milestone 6. |

## Dependencies

- The Cloud Scheduler trigger (#142, PR #144) is merged and deployed. Its first scheduled run was 2026-12-17 13:17 UTC; confirm #142 is closed (the trigger was verified working) before documenting it as working.
- PRD #152 replaces the Cloud Scheduler trigger with Datadog Workflow Automation. Finish #152 first, so the README describes the new trigger and is written once. Wherever this PRD names Cloud Scheduler, Cloud Workflows, or their scripts, document the trigger that is live when the work starts.

## Decision Log

### 1. Audience (2026-12-17)
**Decision**: The README is for Whitney and visitors to the public repo. Detailed AI-facing instructions stay in `.claude/CLAUDE.md`, and the README links there instead of repeating them.
**Rationale**: `.claude/CLAUDE.md` already holds the operational rules AI sessions need; copying them into the README would create two copies that drift.

### 2. Scope (2026-12-17)
**Decision**: Refresh both `README.md` and `docs/development-setup.md`.
**Rationale**: `docs/development-setup.md` has the same staleness (for example, secrets "via GitHub Actions secrets (not vals)"). Fixing only the README would leave the two contradicting each other.

### 3. Scheduler documentation folded in (2026-12-17)
**Decision**: The README lines made wrong by the Cloud Scheduler trigger (#142) are fixed in this PRD, not in a separate small PR.
**Rationale**: The README was already wrong in several places, Whitney planned to start this PRD next, and one review costs less than two.
**Rejected**: A small scheduler-only README PR first.

### 4. Verification method (2026-12-17)
**Decision**: Use `/write-docs` to run every documented command and capture real output, and check every claim against the code.
**Rationale**: A read-through alone is how the current README drifted; verifying against the code keeps it from describing things that aren't true.

## Milestones

- [ ] **Accuracy inventory of both files**: Read `README.md` and `docs/development-setup.md` line by line. For each factual claim or command, find its source of truth from the list in Technical Architecture and classify it as correct, wrong, missing-from-docs, or unclear (the code alone can't settle it; say what would, such as a question for Whitney or a command to run). Also list the system behaviors that neither file mentions, starting from the Problem Statement list. Write the result into this PRD as a new `## Accuracy Inventory` section (a table with columns: file and line, claim, status, source file). Do not edit either doc in this milestone. This inventory is what every later milestone works from.

- [ ] **Structure agreed with Whitney**: Step 0: Read the `## Accuracy Inventory` section. It must exist before this milestone begins — the Accuracy inventory milestone gates this milestone. Propose a section outline for `README.md` and for `docs/development-setup.md`, following the reading order in User Experience → After, and say which topics link to `.claude/CLAUDE.md` instead of being explained in full (Decision 1). Present the outline to Whitney with a recommendation and get her approval, then record the approved outline as a new Decision Log entry. Do not start writing prose before she approves.

- [ ] **README: what the system does and how it decides**: Step 0: Read the approved outline in the Decision Log. Write the README sections covering what gets posted and where (career posts to Micro.blog, social posts to LinkedIn, Bluesky, Mastodon, and micro.blog, and personal posts that Whitney makes by hand), the Social Posts Queue and its producer (the Journal repo's `/write-social-posts` skill), and the daily posting rules (one managed post per day by default, day-parity priority with three-tier fallback, catch-up runs, and the optional two-posts-per-day mode). Use `/write-docs`. Check each rule against `src/` and `.github/workflows/daily-sync.yml`, not against `.claude/CLAUDE.md` alone. Do not edit `.claude/CLAUDE.md` or any code in this milestone; record any code bug or CLAUDE.md error you find as a new issue.

- [ ] **README: how runs are triggered, set up, and monitored**: Step 0: Read the approved outline in the Decision Log. Write the sections on triggering (Cloud Scheduler → Cloud Workflows → `workflow_dispatch`, why GitHub's late cron made this necessary, the backup crons, and that the GitHub token stays only in Secret Manager), setup (prerequisites, `vals` and `.vals.yaml`, Google Secret Manager versus GitHub Actions secrets, `scripts/setup-cloud-scheduler.sh` and `scripts/teardown-cloud-scheduler.sh`, and LinkedIn token refresh with `src/linkedin-oauth-setup.js`), and monitoring (the Datadog heartbeat and token-expiry metrics and their monitors in `datadog/monitors/`). Use `/write-docs` and run every command that is safe to run (see Risks & Mitigation). For commands that post or would print a secret, show the command without output and say why. Before describing the trigger as working, check that issue #142 is closed (`gh issue view 142 --json state`); if it's still open, ask Whitney whether the trigger has been verified. Do not edit `.claude/CLAUDE.md` or any code in this milestone; record any code bug or CLAUDE.md error you find as a new issue.

- [ ] **docs/development-setup.md refreshed to match**: Step 0: Read the `## Accuracy Inventory` section and the approved outline. Rewrite `docs/development-setup.md` for local development so it agrees with the new README: fix the secrets description, list the current `npm` scripts from `package.json`, describe how to run unit, bats, integration, and e2e tests, and keep the `DRY_RUN=true`-inside-`vals exec` safety rule. Use `/write-docs` and run each command. Where the README already covers a topic, link to it instead of repeating it. Do not edit `.claude/CLAUDE.md` or any code in this milestone.

- [ ] **Project structure, cross-links, and final verification**: Re-run the inventory check from the first milestone against current `main` to catch changes made since it ran. Replace the README's project structure section with the current layout of `src/`, `scripts/`, `cloud/`, `datadog/monitors/`, `tests/`, and `docs/`, generated from the real file tree. Confirm both files link correctly to each other and to `.claude/CLAUDE.md`, that every row in the inventory is resolved, and that no secret value appears in either file. Get Whitney's approval of the final text, then update `PROGRESS.md` with an entry describing the refresh.

## Implementation Plan

### Phase 1: Inventory and structure
Milestones 1 and 2. No doc edits until the outline is approved.

### Phase 2: Writing
Milestones 3 through 5, each verified with `/write-docs`.

### Phase 3: Final verification
Milestone 6.
