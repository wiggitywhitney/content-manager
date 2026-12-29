# Research: Bits Code and CodeRabbit Working Together

**Project:** content-manager
**Last Updated:** 2026-12-29

## Update Log
| Date | Summary |
|------|---------|
| 2026-12-29 | Initial research |

## Summary

Neither product documents a way to connect the two directly. The pieces for a small bridge exist, but one link is untested: whether Bits Code answers an `@Datadog` comment written by a bot. Turn auto-push on with the **Code-only work** option, but first move the posting secrets to where a branch can't read them.

## Surprises

- 🟢 **Auto-push is what makes Bits Code act on pull request comments.** The docs don't say so. The settings page and the bot do.
- 🟢 **Auto-push is one setting for the whole Datadog org.** The settings pages have no option per repo or per person. The closest control is a list of blocked repos, and every other connected repo is allowed.
- 🟢 **CodeRabbit has its own fixing loop, called Autofix.** It doesn't use Bits Code, and it costs credits.
- 🟢 **Repository secrets are readable by a workflow on any branch pushed to this repo.** With auto-push off, a person looks at the code before it is pushed. Auto-push removes that step.

## Findings

### 1. Does Bits Code act on reviews by itself?

**Source says:** "Iterate on pull or merge requests in response to comments on GitHub, GitLab, and Azure DevOps: mention `@Datadog` in a comment to ask Bits Code for updates" ([Bits Code](https://docs.datadoghq.com/bits_ai/bits_code/))

**Source says:** "Lets Bits push to a branch when it's done, so it can fix CI and act on PR comments." ([Bits Code settings](https://app.datadoghq.com/code/settings/admin), read 2026-12-29)

**Observed:** With auto-push off, the bot replied "I can only handle PR comments if auto-push is enabled" on [PR #160](https://github.com/wiggitywhitney/content-manager/pull/160).

**Interpretation:** 🟢 The documented trigger is an `@Datadog` mention, and it needs auto-push. 🔴 Not documented: whether it acts on a review with no mention, whether it answers other bots, and which GitHub users it obeys. This repo is public, so anyone can comment on its pull requests.

Bits Code [automations](https://docs.datadoghq.com/bits_ai/bits_code/automations/) start from a Datadog finding, a custom prompt, or a schedule. 🟢 A pull request review is not on that list.

### 2. Can CodeRabbit hand its findings to another agent?

**Source says:** "Include the '🤖 Prompt for Coding Agents' section in inline review comments to provide codegen instructions for AI agents." It is on by default. ([configuration schema](https://www.coderabbit.ai/integrations/schema.v2.json))

**Interpretation:** 🟡 The findings are written so that another agent can read them. The settings schema and the [command list](https://docs.coderabbit.ai/reference/review-commands) have no setting that mentions or starts another vendor's agent.

CodeRabbit's own Autofix is the closest thing to a finished loop:

**Source says:** "Turns on Autofix, which keeps fixing CodeRabbit findings and failing required CI checks, and resolves merge conflicts, on the pull request." and "Autofix needs Carrot credits or active Agent usage billing." ([Review commands](https://docs.coderabbit.ai/reference/review-commands#autofix))

**Source says:** "Enabling Autofix authorizes automatic publication and follow-up fixes. You do not approve each patch separately." ([Deliver changes](https://docs.coderabbit.ai/code/deliver-changes))

**Interpretation:** 🟡 Autofix has no documented step for skipping a finding. CodeRabbit would also be fixing and checking its own findings, and Bits Code would have no part in it. CodeRabbit estimates 1 to 2 credits (1 credit is $1) for each repair ([access and billing](https://docs.coderabbit.ai/code/access-and-billing)). Whether this account has credits was not checked.

### 3. Can Bits Code follow the triage rubric?

**Source says:** "Bits Code ingests custom instruction files from your repository, including: `AGENTS.md`, `CLAUDE.md` [...]" ([Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/#configure-custom-instructions))

**Interpretation:** 🟡 Probably. It already reads this repo's `.claude/CLAUDE.md` (PRD #153, Decision 13). The rubric (Fix, Defer, Skip) is not in that file, so it would have to be added. CodeRabbit also reads `.claude/CLAUDE.md` as a [code guideline](https://docs.coderabbit.ai/knowledge-base/code-guidelines). How well Bits Code triages is untested. In PR #160 it fixed only the crash until a request named the root cause, so the rubric should also tell it to find the root cause first.

### 4. What does each auto-push option allow?

| Option | Meaning |
|---|---|
| **Never** (current) | "Bits never pushes code without review." |
| **Code-only work** | The settings page doesn't explain it. The docs describe "limiting auto-push to code-only workflows or requiring review when telemetry is involved". |
| **Always** | Not explained. Presumably it includes work based on telemetry, such as errors and traces. |

**Source says:** "Auto-push only opens PRs or MRs and pushes changes; it never merges code." and "Datadog scans all Agent-generated code before pushing changes, but these safeguards are not foolproof." ([Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/#enable-auto-push))

**Interpretation:** 🟡 **Code-only work** fits this repo. A fix that comes from an investigation of a failed run uses telemetry, so it should still wait for a person. Whether pull request comments count as code-only work is untested.

### Risks of turning it on for this repo

- 🟢 A workflow file changed on a branch can run before any merge, with this repo's secrets. The posting tokens are repository secrets.
- 🟡 Datadog's official GitHub app lists `workflows: write` among the permissions it asks for. Whether this installation has it couldn't be read.
- 🟢 `main` has no branch protection and no rulesets. The docs say that Bits Code creates branches, but nothing on GitHub's side enforces it.
- 🟢 `daily-sync` starts only from its schedule or a manual dispatch, so a pushed branch doesn't start it.

**The fix:** Move the posting secrets into a GitHub environment that only `main` can use.

**Source says:** "Only branches and tags that match your specified name patterns can deploy to the environment.", "Secrets stored in an environment are only available to workflow jobs that reference the environment.", and "Deployment branches and tags are available for all public repositories." ([Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments))

The repository-level copies must be deleted afterward, or the move protects nothing. A ruleset that requires a pull request for `main` closes the other gap.

### A possible bridge

A GitHub workflow runs when CodeRabbit submits a review and posts one `@Datadog` comment: triage this review with the rubric in `.claude/CLAUDE.md`, fix what is marked Fix, and reply to the rest with the reason. It needs permission to write pull request comments and no secrets.

- 🟡 The loop would end by itself. A clean follow-up review from CodeRabbit leaves no review object, so nothing starts the workflow.
- 🔴 It works only if Bits Code answers a comment written by `github-actions[bot]`. Test this before building anything.
- 🟡 CodeRabbit pauses its automatic reviews after 5 reviewed pushes by default (`reviews.auto_review.auto_pause_after_reviewed_commits`). That happened on PR #160, and it would stop the loop early.

## Recommendation

1. Move the posting secrets into an environment that only `main` can use, and protect `main`.
2. Then set auto-push to **Code-only work**.
3. Add the rubric to `.claude/CLAUDE.md`, and test on a small pull request: a comment from Whitney first, then the same comment from a workflow.
4. If the second test fails, that missing link is the feature request for the Bits Code product manager.

## Caveats

- The option meanings come from the settings page and one paragraph of docs. **Code-only work** is not precisely defined in either.
- No public example of Bits Code answering another bot was found. That is not proof that it doesn't.

## Sources

- [Bits Code](https://docs.datadoghq.com/bits_ai/bits_code/): the `@Datadog` mention, the status comment
- [Bits Code Setup](https://docs.datadoghq.com/bits_ai/bits_code/setup/): auto-push, security considerations, instruction files
- [Bits Code Automations](https://docs.datadoghq.com/bits_ai/bits_code/automations/): the list of triggers
- [CodeRabbit review commands](https://docs.coderabbit.ai/reference/review-commands): Autofix and Fix comments
- [CodeRabbit: Deliver changes](https://docs.coderabbit.ai/code/deliver-changes): how Autofix loops
- [CodeRabbit: Access and billing](https://docs.coderabbit.ai/code/access-and-billing): credits
- [CodeRabbit: Code guidelines](https://docs.coderabbit.ai/knowledge-base/code-guidelines): it reads `.claude/CLAUDE.md`
- [CodeRabbit configuration schema](https://www.coderabbit.ai/integrations/schema.v2.json): the prompt for coding agents, the automatic pause
- [GitHub: Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments): environment secrets and branch limits
