// ABOUTME: Checks the committed Datadog monitor definitions: who gets notified, for which states,
// ABOUTME: when the LinkedIn token monitor fires, and what the daily-sync failure monitor matches.

'use strict';

const fs = require('fs');
const path = require('path');

const MONITOR_DIR = path.join(__dirname, '..', 'datadog', 'monitors');
const RECIPIENT = '@wiggitywhitney@gmail.com';

const monitors = Object.fromEntries(
  fs.readdirSync(MONITOR_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => [file, JSON.parse(fs.readFileSync(path.join(MONITOR_DIR, file), 'utf8'))])
);

/** The only notification state each monitor may email about. */
const NOTIFY_STATE = {
  'daily-sync-failure.json': 'is_alert',
  'daily-sync-liveness.json': 'is_no_data',
  'linkedin-token-expiry.json': 'is_alert',
};

test('every monitor definition is accounted for and has a live id', () => {
  expect(Object.keys(monitors).sort()).toEqual(Object.keys(NOTIFY_STATE).sort());
  for (const monitor of Object.values(monitors)) expect(Number.isInteger(monitor.id)).toBe(true);
});

describe.each(Object.entries(NOTIFY_STATE))('%s', (file, state) => {
  test('notifies one address', () => {
    const handles = monitors[file].message.match(/(?<!\S)@\S+/g);
    expect(handles).toEqual([RECIPIENT]);
  });

  // Datadog sends a recovery email to every recipient outside a conditional block,
  // so the whole message, recipient included, sits inside the one state that should notify.
  test(`emails only on ${state}`, () => {
    const { message } = monitors[file];
    expect(message.startsWith(`{{#${state}}}`)).toBe(true);
    expect(message.endsWith(`{{/${state}}}`)).toBe(true);
    expect(message.match(/\{\{[#^]/g)).toHaveLength(1);
  });
});

describe('LinkedIn token monitor', () => {
  const { query, options } = monitors['linkedin-token-expiry.json'];

  // The metric is Math.floor(days left), so 0 means up to 24 hours remain and -1 means expired.
  test('fires only once the token has expired', () => {
    expect(query).toBe('min(last_1d):min:content_manager.linkedin.token_days_until_expiry{*} < 0');
    expect(options.thresholds).toEqual({ critical: 0 });
  });

  test('re-alerts once a day while expired', () => {
    expect(options.renotify_interval).toBe(1440);
    expect(options.renotify_statuses).toEqual(['alert']);
  });

  test('does not alert on missing data', () => {
    expect(options.notify_no_data).toBe(false);
  });
});

describe('daily-sync failure monitor', () => {
  const { type, query, message, options } = monitors['daily-sync-failure.json'];

  test('matches error lines from failed Daily Content Sync jobs in this repo', () => {
    expect(type).toBe('log alert');
    expect(query).toContain('@ci.pipeline.name:\\"Daily Content Sync\\"');
    expect(query).toContain('@git.repository.id_v2:\\"github.com/wiggitywhitney/content-manager\\"');
    expect(query).toContain('@ci.status:error');
    expect(query).toContain('status:error OR \\"Failed to\\" OR \\"ERROR\\"');
    expect(query).toMatch(/\.last\("15m"\) > 0$/);
  });

  test('includes the matching log lines in the notification', () => {
    expect(options.enable_logs_sample).toBe(true);
  });

  test('links to the failed job', () => {
    expect(message).toContain('{{log.attributes.ci.job.url}}');
  });
});
