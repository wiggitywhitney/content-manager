# Research Index

| File | Description | Last Updated |
|------|-------------|--------------|
| [yt-dlp-format-selectors.md](yt-dlp-format-selectors.md) | yt-dlp format selectors, bot detection ("sign in to confirm you're not a bot") in CI, and PO token solutions | 2026-06-03 |
| [microblog-api.md](microblog-api.md) | Micro.blog API capabilities: page editing, cross-posting architecture, POSSE vs direct posting | 2026-04-08 |
| [video-upload-apis.md](video-upload-apis.md) | Video upload flows for Bluesky (separate video service + service token), Mastodon (async 202 poll), and LinkedIn (4-step init/upload/finalize/poll) | 2026-04-25 |
| [linkedin-image-post-text-truncation.md](linkedin-image-post-text-truncation.md) | LinkedIn image post commentary silent truncation — root cause is unescaped `little` text format reserved characters, not the `content.media` format | 2026-05-01 |
| [linkedin-image-alt-text.md](linkedin-image-alt-text.md) | LinkedIn REST API image alt text support — `content.media.altText` in the post body, not the upload flow; write-only (not returned on GET) | 2026-06-04 |
| [datadog-ci-observability.md](datadog-ci-observability.md) | Datadog CI Visibility for GitHub Actions (GitHub App, zero workflow changes), log forwarding toggle, custom metrics via HTTP API, log-based and metric monitors | 2026-12-22 |
| [sharp.md](sharp.md) | sharp image processing: PNG→JPEG conversion, resize API (fit: inside, withoutEnlargement), CJS usage, macOS Homebrew libvips gotcha | 2026-06-18 |
| [cloud-scheduler-workflow-dispatch.md](cloud-scheduler-workflow-dispatch.md) | Cloud Scheduler HTTP job triggering GitHub workflow_dispatch: free tier, plain-text header exposure, fine-grained PAT Actions:write, schedule vs dispatch timing | 2026-12-16 |
| [datadog-dogfooding.md](datadog-dogfooding.md) | Which Datadog products to adopt here: Bits Code and Autonomous Ops for automatic fix PRs, Workflow Automation to replace Google Cloud Scheduler, Test Optimization, Code Security, Synthetics | 2026-12-23 |
| [datadog-synthetics-api-test-definition.md](datadog-synthetics-api-test-definition.md) | Datadog Synthetics v1 test definitions: at most 7 timeframes per test, windows with minutes, JavaScript assertions with the current time, alert timing, GitHub anonymous rate limit from shared locations | 2026-12-23 |
| [datadog-test-optimization-jest.md](datadog-test-optimization-jest.md) | Test Optimization for Jest 30: set up by hand rather than with the GitHub Action, what happens with no API key, and keeping the key away from the code under test | 2026-12-23 |
| [bits-code-coderabbit-loop.md](bits-code-coderabbit-loop.md) | Whether Bits Code and CodeRabbit can run a review loop without a person passing findings along, what auto-push allows, and how to protect the posting secrets before turning it on | 2026-12-29 |
