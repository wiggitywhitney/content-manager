// ABOUTME: Checks the committed Datadog Synthetics definitions: who gets notified, when each test runs,
// ABOUTME: and what its assertion code decides when run against saved GitHub responses and public feeds.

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

const POST_APPEARED = 'post-appeared.json';
const ALL_FILES = [...Object.keys(RUN_ON_TIME_SLOTS), POST_APPEARED];

/**
 * Run a definition's JavaScript assertions the way Datadog does, with a stand-in for dd.expect.
 *
 * @returns {string|null} The failed assertion's message, or null when every assertion passed
 */
function runAssertions(assertions, { statusCode = 200, body }, variables = {}) {
  const dd = {
    variable: { get: (name) => variables[name] },
    response: { statusCode, body: JSON.stringify(body) },
    expect: (actual, message) => ({
      to: {
        equal: (expected) => {
          if (actual !== expected) throw new Error(message);
        },
      },
    }),
  };
  for (const { code } of assertions.filter(({ type }) => type === 'javascript')) {
    try {
      new Function('dd', code)(dd);
    } catch (err) {
      return err.message;
    }
  }
  return null;
}

test('every Synthetics definition is accounted for and has a live public_id', () => {
  expect(Object.keys(definitions).sort()).toEqual([...ALL_FILES].sort());
  for (const definition of Object.values(definitions)) {
    expect(definition.public_id).toMatch(/^[a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3}$/);
    expect(definition.status).toBe('live');
  }
});

describe.each(ALL_FILES)('%s alerts', (file) => {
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

  test('need every location to fail, so one rate-limited IP address sends no email', () => {
    const { locations, options } = definitions[file];
    expect(new Set(locations).size).toBeGreaterThan(1);
    expect(options.min_location_failed).toBe(new Set(locations).size);
  });

  // A test that fails two days in a row stays in Alert overnight, so without this the second day sends nothing.
  test('repeat once a day while the test keeps failing', () => {
    expect(definitions[file].options.monitor_options.renotify_interval).toBe(1440);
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

  test('reads only workflow_dispatch runs of daily-sync on main', () => {
    expect(config.request).toEqual({
      method: 'GET',
      url: 'https://api.github.com/repos/wiggitywhitney/content-manager/actions/workflows/daily-sync.yml/runs?event=workflow_dispatch&branch=main&per_page=5',
    });
  });

  test('runs once every day, in a UTC window that starts 10 minutes after the slot', () => {
    expect(options.scheduling).toEqual({
      timezone: 'UTC',
      timeframes: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from, to })),
    });
    expect(options.tick_every).toBeLessThanOrEqual(600);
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

describe(POST_APPEARED, () => {
  const saved = readJson(FIXTURE_DIR, 'public-feeds-2026-12-23.json');
  const { config, options, message } = definitions[POST_APPEARED];
  const [siteStep, blueskyStep, mastodonStep] = config.steps;

  afterEach(() => jest.useRealTimers());

  const sitePost = (datePublished, contentHtml = '<p>Post</p>') => ({ date_published: datePublished, content_html: contentHtml });
  // How the feed shows a short that the view-count scan posted. These are deliberately not cross-posted.
  const SHORT_HTML = '<p>Short</p>\n<p><video controls="controls" src="https://whitneylee.com/uploads/2026/d3cede673a.mp4"></video></p>';

  /** The saved feeds as they looked late on the given UTC day, cut to the number of entries the live test requests. */
  function feedsAsOf(day) {
    const upToDay = (date) => Date.parse(date) < Date.parse(`${day}T00:00:00Z`) + 24 * 60 * 60 * 1000;
    return {
      site: { items: saved.whitneylee.items.filter((item) => upToDay(item.date_published)).map((item) => sitePost(item.date_published)) },
      bluesky: { feed: saved.bluesky.feed.filter((entry) => upToDay(entry.post.record.createdAt)).slice(0, 10) },
      mastodon: saved.mastodon.filter((status) => upToDay(status.created_at)).slice(0, 10),
    };
  }

  /** Run the three steps in order on the given UTC day. Returns the failed assertion's message, or null. */
  function check(day, { site, bluesky, mastodon }) {
    jest.useFakeTimers({ now: Date.parse(`${day}T22:15:00Z`) });
    const variables = {};
    for (const [step, body] of [[siteStep, site], [blueskyStep, bluesky]]) {
      const dd = {
        response: { statusCode: 200, body: JSON.stringify(body) },
        variable: { set: (name, value) => { variables[name] = value; } },
      };
      new Function('dd', step.extractedValuesFromScript)(dd);
    }
    return runAssertions(mastodonStep.assertions, { body: mastodon }, variables);
  }

  const post = (createdAt, extra = {}) => ({ post: { record: { createdAt } }, ...extra });

  test('reads the three public feeds and requires each to answer with 200', () => {
    expect(config.steps.map((step) => step.request)).toEqual([
      'https://whitneylee.com/feed.json',
      'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=whitneylee.com&limit=10&filter=posts_no_replies',
      'https://hachyderm.io/api/v1/accounts/109309259837205421/statuses?limit=10&exclude_replies=true&exclude_reblogs=true',
    ].map((url) => ({ method: 'GET', url })));
    for (const step of config.steps) {
      expect(step.assertions).toContainEqual({ type: 'statusCode', operator: 'is', target: 200 });
      expect(step.allowFailure).toBe(false);
    }
  });

  test('runs every day after the evening run and before midnight UTC', () => {
    expect(options.scheduling).toEqual({
      timezone: 'UTC',
      timeframes: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from: '22:15', to: '23:45' })),
    });
  });

  test('the message includes the failed assertion and says to check the queues', () => {
    expect(message).toContain('{{synthetics.failed_step.failure.message}}');
    expect(message).toMatch(/queues? (is|are) empty/);
  });

  test.each(['2026-11-22', '2026-12-06', '2026-12-23'])('passes on %s, when all three have a post', (day) => {
    expect(check(day, feedsAsOf(day))).toBeNull();
  });

  test.each(['2026-12-16', '2026-12-17', '2026-12-18'])('passes on %s, a social-only day with no whitneylee.com post', (day) => {
    expect(check(day, feedsAsOf(day))).toBeNull();
  });

  test.each(['2026-12-19', '2026-12-20', '2026-12-21'])('fails on %s, when cross-posting was broken', (day) => {
    expect(check(day, feedsAsOf(day))).toBe(`whitneylee.com has a post dated ${day} UTC, but there is none on Bluesky or Mastodon`);
  });

  test.each(['2026-12-07', '2026-12-15'])('fails on %s, when nothing posted', (day) => {
    expect(check(day, feedsAsOf(day))).toBe(`No post dated ${day} UTC on whitneylee.com, Bluesky, or Mastodon`);
  });

  test('names only Bluesky when only Bluesky is missing the post', () => {
    const feeds = feedsAsOf('2026-12-23');
    feeds.bluesky.feed.shift();
    expect(check('2026-12-23', feeds)).toBe('whitneylee.com has a post dated 2026-12-23 UTC, but there is none on Bluesky');
  });

  test('names only Mastodon when only Mastodon is missing the post', () => {
    const feeds = feedsAsOf('2026-12-23');
    feeds.mastodon.shift();
    expect(check('2026-12-23', feeds)).toBe('whitneylee.com has a post dated 2026-12-23 UTC, but there is none on Mastodon');
  });

  test('does not count a Bluesky repost as a post', () => {
    const repost = post('2026-12-23T15:00:00Z', { reason: { $type: 'app.bsky.feed.defs#reasonRepost' } });
    const feeds = { site: { items: [] }, bluesky: { feed: [repost] }, mastodon: [] };
    expect(check('2026-12-23', feeds)).toContain('No post dated 2026-12-23 UTC');
  });

  test('passes when the only post is a short from the view-count scan, which is never cross-posted', () => {
    const feeds = { site: { items: [sitePost('2026-12-23T12:00:00Z', SHORT_HTML)] }, bluesky: { feed: [] }, mastodon: [] };
    expect(check('2026-12-23', feeds)).toBeNull();
  });

  test('still expects cross-posting when a short and another post share the day', () => {
    const items = [sitePost('2026-12-23T15:00:00Z', SHORT_HTML), sitePost('2026-12-23T12:00:00Z')];
    expect(check('2026-12-23', { site: { items }, bluesky: { feed: [] }, mastodon: [] })).toContain('there is none on Bluesky or Mastodon');
  });

  test('uses the UTC date of a post whose local date is a day earlier', () => {
    const feeds = {
      site: { items: [sitePost('2026-12-22T20:30:00-05:00')] },
      bluesky: { feed: [post('2026-12-23T01:30:00+00:00')] },
      mastodon: [{ created_at: '2026-12-23T01:30:05.000Z' }],
    };
    expect(check('2026-12-23', feeds)).toBeNull();
    expect(check('2026-12-22', feeds)).toContain('No post dated 2026-12-22 UTC');
  });

  test('fails when every feed is empty', () => {
    expect(check('2026-12-23', { site: { items: [] }, bluesky: { feed: [] }, mastodon: [] })).toContain('No post dated');
  });
});
