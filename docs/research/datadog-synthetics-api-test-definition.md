# Research: Datadog Synthetics API Test Definition

**Project:** content-manager
**Last Updated:** 2026-12-23

## Update Log
| Date | Summary |
|------|---------|
| 2026-12-23 | Initial research, from the docs, the OpenAPI definition, and live requests against the v1 API |

## Findings

### Summary

One Synthetics test can run in at most one time window per day if it must run every day, because the API accepts at most 7 timeframes per test. Checking three daily slots takes three tests. JavaScript assertions can use the current time, and their messages appear in the test result.

### Surprises & Gotchas

- 🟢 **`options.scheduling.timeframes` accepts at most 7 entries.** The docs and the OpenAPI definition don't mention this. Sending 21 entries (3 windows for each of 7 days) returned 400.
  - **API says:** "Maximum number of elements in parameter 'options.scheduling.timeframes' should be 7" (live request, 2026-12-23)
- 🟢 **`from` and `to` accept minutes.** The published examples only show whole hours. `13:27` to `13:57` was accepted and returned unchanged.
- 🟢 **Recovery emails go to every recipient outside a conditional block**, as with monitors. Keep the whole message inside `{{#is_alert}}`.
- 🟢 **Running an unpaused test by hand can alert.** Running a paused test by hand can't.
  - **Source says:** "Manually triggered runs (unpaused test) | Yes, if state changes" ([Understanding Synthetic Monitor Alerting](https://docs.datadoghq.com/synthetics/guide/how-synthetics-monitors-trigger-alerts/))
- 🟢 **A test's identifier is the string `public_id`**, not a numeric `id`. The monitor it creates has a separate `monitor_id`.
- 🟡 **On-demand runs from many locations can take over 40 seconds.** Three of eight locations had answered by then.

- 🟢 **A result's `status` is not pass or fail.** 0 means "not alerting", so a failed run can have it. Read `result.passed` from the single-result endpoint. `run_type` 0 is a scheduled run, and 3 was returned for on-demand runs.
- 🟢 **A test in Alert sends nothing new the next day.** Set `monitor_options.renotify_interval` (minutes) to repeat the email.

### Multistep tests

- 🟢 **Tested:** a step's `extractedValuesFromScript` can call `dd.variable.set(name, value)`, and a later step's JavaScript assertion can read it with `dd.variable.get(name)`.
- 🟢 **Tested:** `{{synthetics.failed_step.failure.message}}` in the notification renders the failed assertion's custom message, wrapped in a JSON array.

### Scheduling

- **Source says:** each timeframe requires `day` (integer, 1 to 7), `from`, and `to`; `scheduling` requires `timeframes` and `timezone`. ([OpenAPI definition](https://github.com/DataDog/datadog-api-client-typescript/blob/master/.generator/schemas/v1/openapi.yaml))
- **Source says:** `tick_every` is "The frequency at which to run the Synthetic test (in seconds)", minimum 30, maximum 604800. (same source)

### When a test alerts

- **Source says:** "An alert triggers only when all alerting conditions are met continuously for the configured duration." ([Understanding Synthetic Monitor Alerting](https://docs.datadoghq.com/synthetics/guide/how-synthetics-monitors-trigger-alerts/))
- **Source says:** "If any part of the alerting rule stops being true during the evaluation window, the minimum duration timer resets." (same source)
- **Interpretation:** `min_failure_duration: 600` with `tick_every: 300` needs repeated failures before an email. `min_location_failed` equal to the number of locations means one bad IP address can't alert.

### JavaScript assertions

- **Source says:** "Synthetic Monitoring uses the Chai assertion library, which provides `dd.expect()`, `dd.should`, and `dd.assert()`". ([HTTP Testing](https://docs.datadoghq.com/synthetics/api_tests/http_tests/))
- **Source says:** "They cannot be used to make additional HTTP requests." (same source)
- 🟢 **Tested:** `new Date()` returns the current time, and `dd.response.statusCode` and `dd.response.headers` can be read. A failed assertion's custom message appears in the result as `JS script error at 1:284, AssertionError: <message>`.

### GitHub's anonymous rate limit from Datadog's shared locations

- **Source says:** "The primary rate limit for unauthenticated requests is 60 requests per hour", counted by originating IP address. ([GitHub rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api))
- 🟡 **Tested once, 2026-12-23 14:04 UTC:** all requests returned 200. Requests left out of 60: `aws:ca-central-1` 53, `aws:eu-west-1` 49, `aws:us-east-1` 50. Others share these addresses, so the numbers change.

### Recommendation

Use three tests, one per slot, with the same assertion code and a 30-minute window that starts 10 minutes after the slot. Run each from two locations and alert only when both fail.

### Caveats

- The rate-limit numbers are one sample. A 403 or 429 fails the assertion with the status code, so later results will show whether it happens.

## Sources
- [HTTP Testing](https://docs.datadoghq.com/synthetics/api_tests/http_tests/): JavaScript assertions, alert conditions
- [Understanding Synthetic Monitor Alerting](https://docs.datadoghq.com/synthetics/guide/how-synthetics-monitors-trigger-alerts/): evaluation order, minimum duration, which runs can alert
- [Synthetic Monitoring Conditional Alerting](https://docs.datadoghq.com/synthetics/notifications/conditional_alerting/): message conditions
- [Synthetics v1 OpenAPI definition](https://github.com/DataDog/datadog-api-client-typescript/blob/master/.generator/schemas/v1/openapi.yaml): scheduling, options, and assertion fields
- [GitHub rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api): anonymous limit per IP address
