# PRD: Automatic fix pull requests from Datadog

**GitHub Issue**: [#153](https://github.com/wiggitywhitney/content-manager/issues/153)

**Status**: In Progress

**Priority**: Medium

---

## Next Session

Updated 2026-12-24.

**Where work stands:** Milestones 1 and 2 are on `main` ([PR #156](https://github.com/wiggitywhitney/content-manager/pull/156)). Milestone 3 is done (Decisions 12 and 13). Milestone 4 has not started. The milestone 3 changes are only in this PRD and `PROGRESS.md`. They are pushed to this branch, with no pull request yet. They don't need to be on `main` before milestone 4. Issue #153 stays open.

**Check first**, before any new work:
1. Move the session into the existing worktree, `.claude/worktrees/prd-153`. Confirm with `pwd` and `git branch --show-current`.
2. Run `git fetch origin && git merge --no-edit origin/main`, then `npm test` and `bats tests/*.bats`. The last full run (2026-12-24) passed 911 Jest tests and 40 bats tests with none skipped.
3. Run `gh issue view 138 --repo wiggitywhitney/content-manager --json state`. Milestone 4 needs #138 to be open.
4. Read Decisions 9 to 13 and "Gotchas in the Datadog and GitHub UI" below.

**Resume at:** Milestone 4, the Bits Code trial on #138. Whitney said on 2026-12-24 not to start it until they say so. Ask first. Then Whitney opens [Bits Code](https://app.datadoghq.com/code) in the "Datadog" org, chooses the repo `wiggitywhitney/content-manager`, and pastes in the text of #138.

**Open:**
- Milestone 5: the service `content-manager` is still not mapped to this repo (milestone 3, step 3).
- The Bits Code repository settings still show the `wiggitywhitney` GitHub account as `INCOMPLETE`. The likely cause is the official app's unaccepted permission request (Decision 11); leave that request unaccepted. It did not block the environment or a session.
- The Chrome window described under the gotchas below is still open because the PRD #152 session is using it, and Whitney will enter a private key there. Before closing it, ask that session whether it is finished (on 2026-12-24 `ListAgents` showed it as "PRD #152 Datadog daily-sync trigger"), then ask Whitney. If that session is gone, ask Whitney only.
- Whitney: commit the global rule changes in the `claude-config-live` repo: the "Code Review Triage" section in `global/CLAUDE.md`, `rules/datadog-test-optimization-gotchas.md`, and its row in `rules/README.md`. As of 2026-12-24 they are active on this laptop but uncommitted, because that repo has other uncommitted work.

**Gotchas in the Datadog and GitHub UI:**
- Whitney's work login (`whitney.lee@datadoghq.com`) has two Datadog orgs. Use the one shown as "Datadog" (ID 1347373), which has the content-manager monitors. "Datadog HQ" is the shared company org, where auto-push is on for everyone. Check the org name at the top right before changing anything.
- Whitney asked for the UI work to be done with Playwright. It drives a separate Chrome window with its own profile, and Whitney signs in there by hand. If the window is gone, run `mkdir -p -m 700 /tmp/prd153-browser/profile`, then start it with `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9333 --remote-debugging-address=127.0.0.1 --user-data-dir=/tmp/prd153-browser/profile --no-first-run https://app.datadoghq.com/code` in the background, then connect with `chromium.connectOverCDP('http://127.0.0.1:9333')`. A copy of `playwright-core` is under `~/.npm/_npx/`. Ask before anything that creates or changes a setting.
- Open new tabs in that window and leave Whitney's own tabs alone. Personal pages were open there on 2026-12-24, so ask before closing it. When neither PRD needs it, close it and delete `/tmp/prd153-browser`, which holds the signed-in profile.
- For GitHub, sign in with the username `wiggitywhitney`. Signing in with an email address failed.
- When Datadog's GitHub sign-in shows "Single sign-on to your organization", click the gray Continue button. The green Authorize button beside "Datadog, Inc." gives the connection access to the company's GitHub organization, which this work doesn't need. Whitney was told this on 2026-12-24, and which button was used was not checked.
- Datadog's custom GitHub app form resets every permission to its defaults, including Actions: Write, when the account type changes. For a personal account it also sends Members: Write without showing it. Choose the account type first, and check the permissions on GitHub before installing.

**Gotchas when opening and merging a pull request:**
- CodeRabbit's check shows `pass` even when it reviewed nothing. Read the description: `Review paused` or `Review rate limited` means the commit was not reviewed. A pause has no timer. Push everything first, then comment `@coderabbitai review` once.
- A second local `coderabbit review` can report zero findings without reviewing the new commit. Its last line then says `No fresh detailed file review was performed` and `"reused":true`. Add `--fresh` to get a real review.
- A local hook blocks `gh pr merge` when it can't look up the CodeRabbit status. On 2026-12-23 it blocked a multi-command script that passed the repo name in a shell variable. The same merge worked as a single command with `--repo wiggitywhitney/content-manager` written out. The cause was not confirmed.
- `main` can move while a review runs. Fetch again right before merging. If `main` has moved, merge it, retest, push, and get a new review.
- `gh api` calls to repos in the `DataDog` GitHub organization fail because of its single sign-on rule. Read those public files with `curl` and no login.

## Problem Statement

When daily-sync fails, Whitney gets an email and works out the cause and the fix by hand. Datadog can do much of that: Bits Investigation finds the cause, and Bits Code writes a fix and opens a pull request.

The repo isn't ready for that yet. `daily-sync.yml` is the only GitHub workflow, it doesn't run on pull requests, and the unit tests (`npm test`) never run in CI. Nothing would check an automatically written fix.

## Solution Overview

1. Run the tests on every pull request and report them to Datadog Test Optimization.
2. Try Bits Code on one known bug, #138.
3. Turn on Bits Investigation for the daily-sync failure monitor only, so a failure caused by code can lead to a fix pull request.

## User Experience

### Before
A failure email arrives. Whitney reads logs, finds the cause, and starts a coding session.

### After
A failure email arrives, and an investigation has already started. If code caused the failure, a pull request with passing tests is waiting for review. If a credential caused it, the investigation says which one to rotate. Whitney still reviews and merges everything.

## What to Expect

Automatic fixes will be rare. All five failed runs from 2026-12-17 to 2026-12-21 came from Micro.blog credentials, and no code change would have fixed them. For those, the value is the diagnosis.

## Technical Architecture

Failure monitor alerts → Autonomous Ops scope → Bits Investigation → Bits Code → pull request → test workflow → Whitney reviews and merges.

### What the Datadog docs say

| Fact | Source |
|---|---|
| Test Optimization supports Jest 28 and later. dd-trace v6 needs Node 22 or later. This repo uses Jest 30, and CI uses Node 22. | [JavaScript and TypeScript Tests](https://docs.datadoghq.com/cicd/test_optimization/setup/javascript/) |
| "If you set a value for `NODE_OPTIONS`, make sure it does not overwrite `-r dd-trace/ci/init`. This can be done using the `${NODE_OPTIONS:-}` clause". `test:integration` and `test:e2e` in `package.json` overwrite it today. | [JavaScript and TypeScript Tests](https://docs.datadoghq.com/cicd/test_optimization/setup/javascript/) |
| Bits Code needs a GitHub App with Contents and Pull requests read and write, plus Push events. To read CI results it also needs Checks read, Commit statuses read, and the Check run, Check suite, Issue comment, and Status events. | [Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/) |
| "Auto-push only opens PRs or MRs and pushes changes; it never merges code." | [Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/) |
| "By default, Bits Code has **no internet access** during agent execution." | [Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/) |
| "To have Bits open pull requests for you, enable auto-push. By default, you create the pull request from the suggested fix." | [Bits Remediation](https://docs.datadoghq.com/bits_ai/bits_remediation/) |
| Bits Investigation supports Logs monitors and reads source code from GitHub only. | [Investigate Issues](https://docs.datadoghq.com/bits_ai/bits_investigation/investigate_issues/) |
| An Autonomous Ops scope can watch monitor alerts, chosen by tag or query. | [Bits Autonomous Operations](https://docs.datadoghq.com/bits_ai/bits_autonomous_operations/) |

### Not yet verified

| Question | Milestone | Fallback |
|---|---|---|
| Which GitHub app opens a Bits Code pull request? Datadog's sign-in uses the official one (Decision 12), so that is the likely answer. | 4 | Read `performed_via_github_app` from `gh api repos/wiggitywhitney/content-manager/issues/<PR number>`, and record it. The author alone may not tell: when the Bits Code setting "Create pull and merge requests as Bits Code" is off, the author is the person who started the session. |
| How can the service `content-manager` be mapped to this repo? Saving it by hand did not work. | 5 | For Bits Code, choose the repo by hand when starting a session. Milestone 5 needs another answer. |
| Can an investigation be started by hand on a past alert? | 5 | Wait for the next real failure |

### Design Notes
- The feature PR created by `/prd-done` needs the `run-acceptance` label to trigger acceptance gate CI. This is handled automatically by `/prd-done` when acceptance gate tests are detected.

## Safety Rules for Every Milestone

- The pull request workflow must never receive `GOOGLE_SERVICE_ACCOUNT_JSON` or any platform token. Bits Code pushes branches to this repo, so its code runs with whatever secrets the workflow has. The only secret allowed is a Datadog API key.
- Never use the `pull_request_target` trigger. It gives untrusted code access to secrets.
- Do not put platform tokens in the Bits Code environment, and do not turn on its internet access. This is what stops it from posting to social platforms.
- Do not re-run or start `daily-sync`. Each run can post.
- Keep [Automatic Job Retries](https://docs.datadoghq.com/continuous_integration/pipelines/automatic_retries/) off, and don't grant Actions: Write to the custom GitHub app made for Bits Code (Decision 10). A retry of `daily-sync` can post. The official Datadog app already has Actions: Write, and Decision 11 records why it stays.
- Whitney merges every pull request that Bits opens.

## Working in Parallel with PRD #152

Another session may be implementing PRD #152 (`prds/152-datadog-trigger-and-synthetics.md`) at the same time.

- Work only in this PRD's own worktree, `.claude/worktrees/prd-153`, on branch `feature/prd-153-automatic-fix-pull-requests`. If `git worktree list` doesn't show it, create it from the main checkout with `git worktree add .claude/worktrees/prd-153 -b feature/prd-153-automatic-fix-pull-requests main`, then run `npm ci` inside it.
- Leave the main checkout on `main`. Do not edit files or switch branches there, or in the other PRD's worktree.
- Commit and push only this PRD's branch. Do not push to `main`.
- Do not use `git stash`. All worktrees share one stash list.
- Both PRDs edit `PROGRESS.md`, `.claude/CLAUDE.md`, `docs/research/datadog-dogfooding.md`, and `docs/research/index.md`, and may both edit `tests/datadog-monitors.test.js`. Change only the lines this PRD needs.
- Before opening a pull request, and again just before merging it, run `git fetch origin`, merge `origin/main` into this branch, and rerun the tests. If a conflict involves the other PRD's changes, keep both sides. If you can't, stop and ask Whitney.
- Milestones 1 and 2 must be merged to `main` before milestone 4 starts, so the pull request that Bits Code opens for #138 gets the test check.
- Do not write `Closes #153` in a pull request that finishes only some of the milestones.
- After a pull request that finishes only some of the milestones merges, keep the branch and worktree, merge `origin/main` into the branch, and continue. After the last one merges, run `git worktree remove .claude/worktrees/prd-153` from the main checkout, then delete the branch. `git checkout main` fails inside the worktree, because the main checkout already has `main`.

## Success Criteria

- Every pull request runs the unit tests and the bats tests, and a failing test fails the check.
- Test results for this repo appear in Test Optimization.
- Bits Code has produced one pull request for #138, and Whitney has recorded whether it was good enough to merge.
- An alert from the failure monitor starts an investigation. Alerts from the liveness and token monitors don't.

## Risks & Mitigation

| Risk | Mitigation |
|---|---|
| Bits "fixes" a credential failure with a code change, such as swallowing the error | The scope guidance says credential failures need a rotation, not code. Auto-push stays off until Whitney has reviewed real suggestions. |
| An automatic fix breaks posting in a way the tests miss | Whitney reviews every pull request. CodeRabbit reviews them too. |
| Adding dd-trace makes the tests depend on Datadog | The tests must pass with no API key present, as on a pull request from a fork. |
| Investigations create noise | The scope covers one monitor. |

## Dependencies

- None on other PRDs. This can be done before or after PRD #152.
- Issue #138 must still be open for milestone 4. If it has been fixed, ask Whitney to choose another reproducible code bug.

## Decision Log

### 1. Order: tests, then Bits Code, then Bits Investigation (2026-12-22)
**Decision**: Build in that order.
**Rationale**: Each step depends on the one before. A fix needs tests to check it, and an investigation needs Bits Code to write the fix.

### 2. Try Bits Code on #138 (2026-12-22)
**Decision**: Use a known bug for the first trial.
**Rationale**: It is a real, reproducible code bug with clear acceptance criteria. Waiting for a failure caused by code could take months.

### 3. A scope, not a scheduled automation (2026-12-22)
**Decision**: Use an Autonomous Ops scope on the failure monitor.
**Rationale**: It acts only when something failed.
**Rejected**: The "Fix frequent errors for a repo" [automation template](https://docs.datadoghq.com/bits_ai/bits_code/automations/), which scans logs on a schedule even when nothing is wrong.

### 4. Datadog cost is not a factor (2026-12-22)
**Decision**: Don't weigh price when choosing between Datadog options.

### 5. Built at the same time as PRD #152, in separate worktrees (2026-12-23)
**Decision**: Two sessions run at once, one per PRD, each in its own worktree and branch. Issue #154 (Code Security scanning) waits until this PRD's test workflow is on `main`.
**Rationale**: PRD #152 waits on real daily runs, and this PRD can move during those waits. #154 leads to package upgrades, and the test workflow will check them.
**Rejected**: Sharing one checkout, because one session's branch switches and commits would disturb the other's. Running #154 as a third session now, because its upgrades would have no pull request tests and could also change `package.json`.

### 6. Set up Test Optimization by hand, not with Datadog's GitHub Action (2026-12-23)
**Decision**: Add `dd-trace` as a dev dependency and set its variables, including the API key, on the unit test step only.
**Rationale**: Only one step can see the key, and `package-lock.json` pins the version. With no key, dd-trace sends nothing and the tests still run.
**Rejected**: `datadog/test-visibility-github-action`, because it gives the key to every later step in the job and marks the key as required.

### 7. Remove the Datadog API key before unit tests run (2026-12-23)
**Decision**: A Jest setup file deletes `DD_API_KEY` before each test file runs.
**Rationale**: The code in `src/` sends metrics whenever that variable is set. With a dummy key, one test run made 114 calls to Datadog with made-up post results. A real key would have put them on the dashboard. This prevents accidents and is not a security barrier: code on a branch in this repo can still read the key.

### 8. A separate Datadog API key for pull request tests (2026-12-23)
**Decision**: Whitney approved a new Datadog API key named `content-manager-pr-tests`, stored only as the GitHub Actions secret `DD_API_KEY`. To rotate it, create a new key in Datadog, run `gh secret set DD_API_KEY`, wait for any test run queued or started before the change to finish, then revoke the old one.
**Rationale**: Code on any branch in this repo can read it. Revoking it doesn't affect anything else.
**Rejected**: Reusing `datadog-commit-story-dev`, because revoking that would also stop daily-sync's metrics.

### 9. Use the "Datadog" org, not "Datadog HQ" (2026-12-24)
**Decision**: Whitney chose the org named "Datadog" (ID 1347373) for Bits Code. Bits AI is enabled there, and Whitney is an admin. Auto-push is **Never** and internet access is **No Internet Access**, both org-wide, and both were already set that way.
**Rationale**: The monitors are in this org, and its settings already match the Safety Rules.
**Rejected**: "Datadog HQ", the shared company org. Auto-push is **Always** there, internet access is an allowlist, and Whitney can't change either.

### 10. A custom GitHub app for Bits Code, on this repo only (2026-12-24)
**Decision**: Created the private GitHub app [`datadog-bits-content-manager`](https://github.com/settings/apps/datadog-bits-content-manager) through Datadog's custom installation form and installed it on `content-manager` only. Permissions: Contents and Pull requests write; Checks, Commit statuses, and Metadata read. It has no Actions access. Members: Write, which the form added, was removed before the app was installed.
**Rationale**: It gives Bits Code what the docs require and can't start `daily-sync`.
**Rejected**: Accepting the official app's new permissions, because GitHub accepts the whole set or none, and the official app is installed on every repo.
**Correction (2026-12-24)**: Datadog's GitHub sign-in uses the official app, not this one (Decision 12). Don't count on this app's narrower permissions to limit Bits Code.
**Known gap**: The app is not subscribed to the Issue comment event, because the form drops it when Issues is set to None. The docs list that event only for the optional use of CI results, which also needs auto-push.

### 11. The official Datadog app keeps its Actions: Write access (2026-12-24)
**Decision**: Leave the "Datadog Official" GitHub app as it is: installed on all of Whitney's repos, with read and write access to Actions. Do not accept its pending permission request. This is an exception to the rule against Actions: Write.
**Rationale**: It was the only connected app until 2026-12-24, so it almost certainly sends the GitHub Actions data and logs that the daily-sync failure monitor and milestone 5 need. Auto Job Retries is off for the org, with 0 rules. All 516 `daily-sync` runs to date were started under `wiggitywhitney`, and none was re-run.
**Remaining risk**: Only Datadog's settings stop this app from starting `daily-sync`. Keep Auto Job Retries off.
**Rejected**: Removing `content-manager` from the app, because the failure monitor could stop seeing failures. Moving the Actions data to a read-only app first would meet the rule fully, but it is more setup and belongs in its own issue if Whitney wants it later.

### 12. Whitney's GitHub account is connected through the official Datadog app (2026-12-24)
**Decision**: Whitney approved connecting `wiggitywhitney` to Datadog through the "Datadog Official" app. The app's pending permission request stays unaccepted.
**Rationale**: Bits Code would not run the setup command without it ("Authentication required. Please connect to GitHub to run setup commands"). It adds no permissions or repos beyond what that app already has (Decision 11).
**Rejected**: Signing in through the custom app from Decision 10. Datadog's sign-in link sends people to the official app even when given the custom app's ID (6380464). Not connecting, because the setup command can't run without it.
**Remaining risk**: Datadog can act on GitHub as Whitney, on all of Whitney's repos, with Actions: Write. That is enough to start `daily-sync`. Only Datadog's settings prevent it. It is not known whether the Bits Code agent can use this connection directly. To undo it, revoke "Datadog Official" under Authorized GitHub Apps in GitHub's [Applications settings](https://github.com/settings/apps/authorizations).

### 13. Bits Code settings, and no root `AGENTS.md` (2026-12-24)
**Decision**: Saved an environment for `content-manager`, under Bits Code > Settings > [Repositories](https://app.datadoghq.com/code/settings/repositories) > Environments, with Node 22.13.1, the setup command `npm ci`, caching off (the form turns it on by default), and no variables or secrets. The setup test passed. The org has no global variables or secrets to inherit. After the save, auto-push was still **Never**, internet access was **No Internet Access**, and environments could not override it. Don't add a root `AGENTS.md`.
**Rationale**: In [a test session](https://app.datadoghq.com/code/d75c065b-cf0a-4176-9f46-74e636a79e28), Bits Code was asked how `DRY_RUN` must be set for `post-social-content.js`. It answered correctly: inside the `vals exec` subprocess, because setting it in front of `vals exec` drops it and the posts go live. It named `.claude/CLAUDE.md` as the source and said the file loads automatically. In the same session `npm test` passed all 911 tests.
**Known gap**: The agent's shell ran Node 24.13.0, not 22.13.1, although `DD_NODE_VERSION=22.13.1` was set. The tests pass on 24, and the pull request check runs on 22, so nothing was changed.
**Not explained**: On the laptop, `npm ci` changes most of the 1,875 tracked `node_modules` files, but `git status` in the session was clean. Bits Code's claim that git tracks no `node_modules` files is wrong. Check the file list of its first pull request.

## Milestones

- [x] **1. Tests run on every pull request**: Add `.github/workflows/pr-tests.yml`, triggered by `pull_request`, with `permissions: contents: read`. It runs `npm ci`, `npm test`, and `bats tests/*.bats` on Node 22, with no secrets. First run both suites locally with no credentials (without `vals exec`) and list every test that needs a secret or a locally installed tool such as `vals`. For each one, install the tool in CI or explain in the PRD why it can't run there. Do not skip a test silently. Leave the integration and e2e suites out, because they need Google credentials (see Safety Rules).
  - Local check (2026-12-23): with no credentials, an empty home folder, and only the system tools and Node on `PATH`, all 783 Jest tests and all 35 bats tests passed and none were skipped. No test needs a secret. The tests that involve `gcloud` and `gh` use stubs, and `vals` is only checked as text in files. bats is the only tool CI has to install.
  - Result (2026-12-23): both checks passed on [PR #156](https://github.com/wiggitywhitney/content-manager/pull/156), and both failed on [a temporary commit with one broken Jest test and one broken bats test](https://github.com/wiggitywhitney/content-manager/actions/runs/51364984365), since removed. The local pre-push hook also runs `npm test`, so pushing the broken test needed `--no-verify`, which Whitney approved once.
  - Gotcha: GitHub also skips `pull_request` workflows when the newest commit message contains `[skip ci]`. Never use it on the last commit pushed to a pull request, or the tests don't run.
  - Gotcha: 1,875 `node_modules` files are tracked in git, and `npm ci` changes most of them. Stage files by path, and leave those changes out of commits.
  - Done when: a pull request shows a passing check, and a temporary commit with a broken test shows a failing one. Remove that commit before merging.

- [x] **2. Test Optimization reporting**: Related research: [Datadog Test Optimization for Jest 30](../docs/research/datadog-test-optimization-jest.md). Read [JavaScript and TypeScript Tests](https://docs.datadoghq.com/cicd/test_optimization/setup/javascript/) first. Run `/research Datadog Test Optimization for Jest 30 on GitHub Actions: agentless setup compared with the auto-instrumentation GitHub Action, and behavior when DD_API_KEY is missing` and include its full output. Then:
  - Ask Whitney to approve storing a Datadog API key as a GitHub Actions secret. The other jobs read it from Google Secret Manager, but that needs the Google service account, which this workflow must not have.
  - Turn on reporting in `pr-tests.yml`.
  - Change `test:integration` and `test:e2e` in `package.json` to keep an existing `NODE_OPTIONS`, with a test that proves it. Leave their reporting off.
  - Result (2026-12-23): two runs on [PR #156](https://github.com/wiggitywhitney/content-manager/pull/156) each reported all 797 unit tests under the service `content-manager`. Runs before the secret existed passed without a key. No `content_manager.social_post.result` or heartbeat metric came from the test runs.
  - Done when: a pull request's results appear in Test Optimization, and the workflow still passes with no API key.

- [x] **3. Bits Code set up**: Read [Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/) first. Do these one at a time in the Datadog UI, and get Whitney's approval before each change:
  1. Done 2026-12-24: confirm that Bits AI products are enabled (Decision 9).
  2. Done 2026-12-24: grant the GitHub permissions through a custom app (Decisions 10 and 11). `content-manager` now appears in the repo list on the [Sessions](https://app.datadoghq.com/code) page.
  3. Did not work: map the service `content-manager` to this repo. On 2026-12-24, saving it on the [setup page](https://app.datadoghq.com/source-code/setup/apm?service=content-manager) returned 201, but a later check on the same day found no repo selected there and only `commit-story` in Bits Code's list. A possible cause is that `content-manager` sends no traces. Don't save it again the same way. Milestone 4 doesn't need it, and milestone 5 does.
  4. Done 2026-12-24: create an environment for `content-manager` (Decision 13). It needed a GitHub sign-in first (Decision 12).
  5. Done 2026-12-24: auto-push is still **Never**.

  Then ask Bits Code a question that only `.claude/CLAUDE.md` answers, such as "How must DRY_RUN be set when running post-social-content.js?" If it can't answer, add the root `AGENTS.md`.
  - Result (2026-12-24): it answered correctly and passed all 911 tests in its environment (Decision 13).
  - Done when: Bits Code answers correctly and can run `npm test` in its environment. Record the settings and the answer in the Decision Log.

- [ ] **4. Bits Code trial on #138**: Step 0: Read the Decision Log entries from milestone 3 (Decisions 12 and 13). They must exist before this milestone begins — milestone 3 gates this milestone. Have Whitney start a Bits Code session with the text of issue #138 as the request, and create the pull request from its suggested fix. Check that the pull request changes no `node_modules` files (Decision 13). Review it against the acceptance criteria in #138, including whether it wrote the required tests. Do not fix its code by hand before recording the result.
  - Done when: the Decision Log says what Bits got right, what it got wrong, how many rounds it took, and whether Whitney merged it. A rejected fix still completes this milestone, but then ask Whitney whether to continue to milestone 5.

- [ ] **5. Bits Investigation on the failure monitor**: Step 0: Read the Decision Log entry from milestone 4. It must exist before this milestone begins — milestone 4 gates this milestone. All three monitors share the tag `service:content-manager`, so add the tag `bits:investigate` to `datadog/monitors/daily-sync-failure.json` only. Write a failing test first in `tests/datadog-monitors.test.js` that this monitor has the tag and the others don't, then apply the file with `src/apply-datadog-monitor.js`. Confirm that Datadog knows which repo the service `content-manager` belongs to (milestone 3, step 3), or find out how an investigation would reach it. Give Whitney the steps to create a scope that watches alerts with that tag, with this guidance text:

  > Daily Content Sync posts to social platforms. Never re-run or start the workflow. If the failure is a rejected or expired credential, name the credential and stop, because it needs a rotation and not a code change. Suggest a code fix only when the code is wrong. Never suggest hiding or ignoring the error.

  Then start an investigation by hand on a past failure alert, such as one from 2026-12-21, if the UI allows it.
  - Done when: one investigation of a real failure has finished, and the Decision Log says whether its cause was right. The 2026-12-21 failure was a rejected Micro.blog XML-RPC token (#148).

- [ ] **6. Auto-push decision and documentation**: Step 0: Read the Decision Log entries from milestones 4 and 5. They must exist before this milestone begins — milestones 4 and 5 gate this milestone. Recommend to Whitney whether to turn on auto-push, based on those results, and record the decision. Add a section to `.claude/CLAUDE.md` covering the pull request workflow, what starts an investigation, the settings that exist only in the Datadog UI, both GitHub apps, what each may do, and Whitney's GitHub sign-in (Decisions 10 to 12), and the Safety Rules above. Update `docs/research/datadog-dogfooding.md` and `PROGRESS.md`.
  - Done when: a new session could rebuild the setup from `.claude/CLAUDE.md` alone.
