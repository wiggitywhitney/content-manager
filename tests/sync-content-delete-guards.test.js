// ABOUTME: Runs the whole syncContent() against faked Google Sheets and Micro.blog to check that
// ABOUTME: a row with an invalid date never has its post deleted or its Column H URL cleared.
'use strict';

const https = require('https');

// Fake the Google Sheets client. Nothing inside src/ is mocked.
jest.mock('googleapis', () => {
  const sheetsClient = {
    spreadsheets: { values: { get: jest.fn(), update: jest.fn() } },
  };
  return {
    google: {
      auth: { GoogleAuth: jest.fn() },
      sheets: jest.fn(() => sheetsClient),
    },
    __sheetsClient: sheetsClient,
  };
});

const { __sheetsClient: sheetsClient } = require('googleapis');

const MICROPUB = 'https://micro.blog/micropub';
const QUERY_URL = `${MICROPUB}?q=source&limit=100&offset=0`;
const HEADER = ['Name', 'Type', 'Show', 'Date', 'Location', 'Confirmed', 'Link', 'Micro.blog URL'];
const LINK = 'https://youtu.be/abc123';

// Environment the module reads at load time or during the run
const ENV = {
  DRY_RUN: 'false',
  GOOGLE_SERVICE_ACCOUNT_JSON: '{}',
  MICROBLOG_APP_TOKEN: 'test-token',
  MICROBLOG_XMLRPC_TOKEN: undefined, // About page update stops before any request
  SPREADSHEET_ID: undefined,
  SHEET_NAME: undefined,
  SHEET_RANGE: undefined,
  HISTORICAL_TAB_NAME: undefined,
  LOG_LEVEL: undefined,
  LOG_FORMAT: undefined,
};

let syncContent;
const savedEnv = {};
const originalFetch = global.fetch;

let micropubPosts;     // posts the fake Micro.blog returns from the source query
let deleteRequests;    // URLs sent in Micropub delete requests
let unexpectedRequests;
let errorLogs;

/**
 * Build a minimal fetch Response for the fields sync-content.js reads.
 */
function fakeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body ?? ''),
  };
}

/**
 * Fake fetch for Micro.blog. Throws on any request it does not expect, so no test
 * can reach the network.
 */
async function fakeFetch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();

  if (method === 'GET' && url === QUERY_URL) {
    return fakeResponse(200, { items: micropubPosts });
  }

  if (method === 'POST' && url === MICROPUB) {
    let body = null;
    try { body = JSON.parse(options.body); } catch { /* form-encoded create request */ }
    if (body && body.action === 'delete') {
      deleteRequests.push(body.url);
      return fakeResponse(202, {});
    }
  }

  unexpectedRequests.push(`${method} ${url}`);
  throw new Error(`Unexpected fetch in test: ${method} ${url}`);
}

function micropubPost({ url, content, published, category = 'Video' }) {
  return { properties: { url: [url], content: [content], published: [published], category: [category] } };
}

/**
 * Serve one Sheet1 data row (row 2) plus an empty historical tab.
 */
function useSheetRow(row) {
  sheetsClient.spreadsheets.values.get.mockImplementation(async ({ range }) => {
    if (range === 'Sheet1!A:K') return { data: { values: [HEADER, row] } };
    if (range === '2024 & earlier!H:H') return { data: { values: [['Micro.blog URL']] } };
    throw new Error(`Unexpected Sheets read in test: ${range}`);
  });
}

function columnHWrites() {
  return sheetsClient.spreadsheets.values.update.mock.calls
    .map(([req]) => req)
    .filter(req => /!H\d+$/.test(req.range));
}

/**
 * Run syncContent() to completion while advancing the fake clock through its delays.
 */
async function runSync() {
  let done = false;
  const run = syncContent().finally(() => { done = true; });
  for (let i = 0; i < 200 && !done; i++) {
    await jest.advanceTimersByTimeAsync(5000);
  }
  if (!done) throw new Error('syncContent() did not finish');
  await run;
}

beforeAll(() => {
  for (const [key, value] of Object.entries(ENV)) {
    savedEnv[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  // DRY_RUN is read when the module loads, so require it after setting the environment
  ({ syncContent } = require('../src/sync-content'));
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  global.fetch = originalFetch;
});

beforeEach(() => {
  micropubPosts = [];
  deleteRequests = [];
  unexpectedRequests = [];
  errorLogs = [];

  sheetsClient.spreadsheets.values.get.mockReset();
  sheetsClient.spreadsheets.values.update.mockReset();
  sheetsClient.spreadsheets.values.update.mockResolvedValue({ data: {} });

  global.fetch = jest.fn(fakeFetch);
  jest.spyOn(https, 'request').mockImplementation(() => {
    throw new Error('Unexpected https.request in test');
  });
  jest.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`process.exit(${code}) called: syncContent() failed`);
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation((...args) => { errorLogs.push(args.join(' ')); });

  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  global.fetch = originalFetch;
});

describe('syncContent() keeps posts for rows with an invalid date', () => {
  test('invalid date and a changed title: no delete request and no Column H write', async () => {
    const postUrl = 'https://whitneylee.com/2025/04/17/thunder-old-title.html';
    useSheetRow(['New Title', 'Video', '🌩️ Thunder', '13/17/2025', '', '', LINK, postUrl]);
    micropubPosts = [micropubPost({
      url: postUrl,
      content: `🌩️ Thunder: [Old Title](${LINK})`,
      published: '2025-04-17T12:00:00Z',
    })];

    await runSync();

    expect(deleteRequests).toEqual([]);
    expect(columnHWrites()).toEqual([]);
    expect(unexpectedRequests).toEqual([]);
    expect(errorLogs.some(line => line.includes('Skipped update for row') && line.includes('13/17/2025'))).toBe(true);
  });

  test('invalid date and a hash slug: no delete request and no Column H write', async () => {
    const postUrl = 'https://whitneylee.com/2025/04/17/8e237a.html';
    useSheetRow(['My Talk', 'Video', '🌩️ Thunder', '13/17/2025', '', '', LINK, postUrl]);
    micropubPosts = [micropubPost({
      url: postUrl,
      content: `🌩️ Thunder: [My Talk](${LINK})`,
      published: '2025-04-17T12:00:00Z',
    })];

    await runSync();

    expect(deleteRequests).toEqual([]);
    expect(columnHWrites()).toEqual([]);
    expect(unexpectedRequests).toEqual([]);
  });

  test('valid date and a changed title: delete request sent and Column H cleared', async () => {
    const postUrl = 'https://whitneylee.com/2025/04/17/thunder-old-title.html';
    useSheetRow(['New Title', 'Video', '🌩️ Thunder', '4/17/2025', '', '', LINK, postUrl]);
    micropubPosts = [micropubPost({
      url: postUrl,
      content: `🌩️ Thunder: [Old Title](${LINK})`,
      published: '2025-04-17T12:00:00Z',
    })];

    await runSync();

    expect(deleteRequests).toContain(postUrl);
    expect(columnHWrites()).toEqual([
      expect.objectContaining({ range: 'Sheet1!H2', resource: { values: [['']] } }),
    ]);
    expect(unexpectedRequests).toEqual([]);
  });
});
