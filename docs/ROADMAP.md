# Roadmap

Open work, in the order it should happen. Finished work is in [PROGRESS.md](../PROGRESS.md).

## Short-term

### In progress
- Start daily-sync from Datadog and prove it with Synthetics ([PRD #152](https://github.com/wiggitywhitney/content-manager/issues/152)) — in progress, in parallel with PRD #153
- Automatic fix pull requests from Datadog ([PRD #153](https://github.com/wiggitywhitney/content-manager/issues/153)) — in progress, in parallel with PRD #152
- Stop the sync from rebuilding the same post every run ([#138](https://github.com/wiggitywhitney/content-manager/issues/138)) — PRD #153 uses this as its Bits Code trial, so don't start it separately

### Up next
- Turn on Datadog Code Security scanning ([#154](https://github.com/wiggitywhitney/content-manager/issues/154)) — ready to start: the pull request tests that will check its package upgrades are on `main`
- Full README refresh ([PRD #145](https://github.com/wiggitywhitney/content-manager/issues/145)) — blocked by PRD #152, so it describes the final trigger
- Guard against duplicate runs double-posting in two-post mode ([#143](https://github.com/wiggitywhitney/content-manager/issues/143)) — after PRD #152, because both change `daily-sync.yml`

## Medium-term

- Auto-adjusting posting cadence based on queue depth ([PRD #125](https://github.com/wiggitywhitney/content-manager/issues/125)) — blocked by #143, because it can turn on two posts a day
- Adopt dot-agent-deck orchestration ([PRD #126](https://github.com/wiggitywhitney/content-manager/issues/126)) — four of six milestones are done on its branch; the next one builds PRD #125 through the deck
- Stop tracking `node_modules` in git ([#159](https://github.com/wiggitywhitney/content-manager/issues/159)) — blocked by PRD #152 and PRD #153, because pulling the removal deletes files from their worktrees

## Long-term

- Decide whether career and social post types should merge ([#108](https://github.com/wiggitywhitney/content-manager/issues/108)) — unblocked; the output is a decision, not code
- Give the end-to-end tests their own Google credentials ([#127](https://github.com/wiggitywhitney/content-manager/issues/127)) — unblocked, not urgent
- Slack notifications for dot-agent-deck ([#128](https://github.com/wiggitywhitney/content-manager/issues/128)) — after PRD #126
- Move the fediverse identity from Hachyderm to Micro.blog ([#28](https://github.com/wiggitywhitney/content-manager/issues/28)) — no deadline
- Automated newsletter with subscriber ownership ([PRD #3](https://github.com/wiggitywhitney/content-manager/issues/3)) — low priority
