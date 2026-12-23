// ABOUTME: Checks the committed Datadog Synthetics definitions: who gets notified, when each test runs,
// ABOUTME: and what its assertion code decides when run against saved GitHub responses.

'use strict';

const fs = require('fs');
const path = require('path');

const SYNTHETICS_DIR = path.join(__dirname, '..', 'datadog', 'synthetics');
const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'synthetics');
const RECIPIENT = '@wiggitywhitney@gmail.com';

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'));
const definitions = Object.fromEntries(
  fs.readdirSync(SYNTHETICS_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => [file, readJson(SYNTHETICS_DIR, file)])
);

/** One test per daily-sync slot, because Datadog allows at most 7 timeframes per test: one window a day. */
const RUN_ON_TIME_SLOTS = {
  'run-on-time-morning.json': { slot: '13:17', from: '13:27', to: '13:57' },
  'run-on-time-midday.json': { slot: '17:17', from: '17:27', to: '17:57' },
  'run-on-time-evening.json': { slot: '21:17', from: '21:27', to: '21:57' },
};

/**
 * Run a definition's JavaScript assertions the way Datadog does, with a stand-in for dd.expect.
 *
 * @returns {string|null} The failed assertion's message, or null when every assertion passed
 */
function runAssertions(assertions, { statusCode = 200, body }) {
  const dd = {
    response: { statusCode, body: JSON.stringify(body) },
    expect: (actual, message) => ({
      to: {
        equal: (expected) => {
          if (actual !== expected) throw new Error(message);
        },
      },
    }),
  };
  for (const { code } of assertions) {
    try {
      new Function('dd', code)(dd);
    } catch (err) {
      return err.message;
    }
  }
  return null;
}

test('every Synthetics definition is accounted for and has a live public_id', () => {
  expect(Object.keys(definitions).sort()).toEqual(Object.keys(RUN_ON_TIME_SLOTS).sort());
  for (const definition of Object.values(definitions)) {
    expect(definition.public_id).toMatch(/^[a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3}$/);
    expect(definition.status).toBe('live');
  }
});

describe.each(Object.keys(RUN_ON_TIME_SLOTS))('%s message', (file) => {
  test('notifies one address', () => {
    expect(definitions[file].message.match(/(?<!\S)@\S+/g)).toEqual([RECIPIENT]);
  });

  // Datadog sends a recovery email to every recipient outside a conditional block.
  test('emails only on is_alert', () => {
    const { message } = definitions[file];
    expect(message.startsWith('{{#is_alert}}')).toBe(true);
    expect(message.endsWith('{{/is_alert}}')).toBe(true);
    expect(message.match(/\{\{[#^]/g)).toHaveLength(1);
  });
});

describe.each(Object.entries(RUN_ON_TIME_SLOTS))('%s', (file, { slot, from, to }) => {
  const saved = readJson(FIXTURE_DIR, 'github-dispatch-runs-2026-12-23.json');
  const { config, options, message } = definitions[file];
  const DAY = '2026-12-22';

  /** The saved response with its newest run created at the given UTC time on DAY, and older runs the day before. */
  const responseWithRunAt = (time) => ({
    ...saved,
    workflow_runs: saved.workflow_runs.map((run, i) => ({
      ...run,
      created_at: i === 0 ? `${DAY}T${time}Z` : `2026-12-21T${slot}:12Z`,
    })),
  });
  const check = (response) => runAssertions(config.assertions, response);

  beforeEach(() => jest.useFakeTimers({ now: Date.parse(`${DAY}T${from}:00Z`) }));
  afterEach(() => jest.useRealTimers());

  test('reads only workflow_dispatch runs of daily-sync', () => {
    expect(config.request).toEqual({
      method: 'GET',
      url: 'https://api.github.com/repos/wiggitywhitney/content-manager/actions/workflows/daily-sync.yml/runs?event=workflow_dispatch&per_page=5',
    });
  });

  test('runs once every day, in a UTC window that starts 10 minutes after the slot', () => {
    expect(options.scheduling).toEqual({
      timezone: 'UTC',
      timeframes: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from, to })),
    });
    expect(options.tick_every).toBeLessThanOrEqual(600);
  });

  test('alerts only when every location fails, so one rate-limited IP address sends no email', () => {
    expect(options.min_location_failed).toBe(new Set(definitions[file].locations).size);
    expect(options.min_location_failed).toBeGreaterThan(1);
  });

  test('names its slot in the message', () => {
    expect(message).toContain(`${slot} UTC`);
  });

  test('passes for a run created on time', () => {
    expect(check({ body: responseWithRunAt(`${slot}:12`) })).toBeNull();
  });

  test('passes at the end of the window too', () => {
    jest.setSystemTime(Date.parse(`${DAY}T${to}:00Z`));
    expect(check({ body: responseWithRunAt(`${slot}:12`) })).toBeNull();
  });

  test('passes for a run created exactly 10 minutes after the slot', () => {
    expect(check({ body: responseWithRunAt(`${from}:00`) })).toBeNull();
  });

  test('fails for a run created 11 minutes late', () => {
    const elevenLate = `${slot.slice(0, 3)}28:00`;
    expect(check({ body: responseWithRunAt(elevenLate) })).toContain(`No daily-sync run was created between ${slot} and ${from} UTC`);
  });

  test('fails for a run created before the slot', () => {
    expect(check({ body: responseWithRunAt(`${slot.slice(0, 3)}16:59`) })).toContain('No daily-sync run was created');
  });

  test('fails when the only runs are from the day before', () => {
    const body = { ...saved, workflow_runs: responseWithRunAt(`${slot}:12`).workflow_runs.slice(1) };
    expect(check({ body })).toContain('No daily-sync run was created');
  });

  test('fails for an empty list', () => {
    expect(check({ body: { total_count: 0, workflow_runs: [] } })).toContain('No daily-sync run was created');
  });

  test.each([403, 429])('fails with the status code when GitHub returns %i', (statusCode) => {
    expect(check({ statusCode, body: { message: 'API rate limit exceeded' } })).toBe(`GitHub returned status ${statusCode}`);
  });
});

test('the three run-on-time tests differ only in their slot', () => {
  const withoutSlot = Object.entries(RUN_ON_TIME_SLOTS).map(([file, { slot, from, to }]) => {
    const { public_id, name, ...definition } = definitions[file]; // eslint-disable-line no-unused-vars
    return JSON.stringify(definition).replaceAll(slot, 'SLOT').replaceAll(from, 'FROM').replaceAll(to, 'TO');
  });
  expect(new Set(withoutSlot).size).toBe(1);
});
