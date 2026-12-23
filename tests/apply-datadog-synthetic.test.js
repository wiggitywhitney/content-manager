// ABOUTME: Unit tests for apply-datadog-synthetic.js — covers create vs. update requests, writing a new
// ABOUTME: test's public_id back to its file, and failing loudly on a missing key or a rejected request.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { applySynthetic } = require('../src/apply-datadog-synthetic');

const PUBLIC_ID = 'abc-def-123';
const API = 'https://api.datadoghq.com/api/v1/synthetics/tests/api';

const definition = {
  name: 'content-manager: test check',
  type: 'api',
  subtype: 'http',
  status: 'live',
  message: 'Test message @someone@example.com',
  locations: ['aws:us-east-2'],
  config: { request: { method: 'GET', url: 'https://example.com' }, assertions: [] },
  options: { tick_every: 300 },
};

describe('applySynthetic', () => {
  let originalFetch;
  let originalEnv;
  let tmpDir;
  let logSpy;

  function writeDefinition(content) {
    const filePath = path.join(tmpDir, 'test.json');
    fs.writeFileSync(filePath, `${JSON.stringify(content, null, 2)}\n`);
    return filePath;
  }

  beforeEach(() => {
    originalFetch = global.fetch;
    originalEnv = { DD_API_KEY: process.env.DD_API_KEY, DD_APP_KEY: process.env.DD_APP_KEY };
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ public_id: PUBLIC_ID, ...definition }) });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-synthetic-'));
    process.env.DD_API_KEY = 'test-api-key';
    process.env.DD_APP_KEY = 'test-app-key';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    logSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test('creates the test with POST when the file has no public_id, and writes the new one back to the file', async () => {
    const filePath = writeDefinition(definition);

    await expect(applySynthetic(filePath)).resolves.toBe(PUBLIC_ID);

    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe(API);
    expect(opts.method).toBe('POST');
    expect(opts.headers).toEqual({
      'Content-Type': 'application/json',
      'DD-API-KEY': 'test-api-key',
      'DD-APPLICATION-KEY': 'test-app-key',
    });
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(opts.body)).toEqual(definition);
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ public_id: PUBLIC_ID, ...definition });
  });

  test('updates the test with PUT when the file has a public_id, and leaves the file unchanged', async () => {
    const filePath = writeDefinition({ public_id: PUBLIC_ID, ...definition });
    const before = fs.readFileSync(filePath, 'utf8');

    await expect(applySynthetic(filePath)).resolves.toBe(PUBLIC_ID);

    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe(`${API}/${PUBLIC_ID}`);
    expect(opts.method).toBe('PUT');
    expect(JSON.parse(opts.body)).toEqual(definition);
    expect(fs.readFileSync(filePath, 'utf8')).toBe(before);
  });

  test('throws with the status and body when Datadog rejects the request, and does not write an id', async () => {
    const filePath = writeDefinition(definition);
    const before = fs.readFileSync(filePath, 'utf8');
    global.fetch.mockResolvedValue({ ok: false, status: 400, text: async () => '{"errors":["bad timeframe"]}' });

    await expect(applySynthetic(filePath)).rejects.toThrow(/400.*bad timeframe/);
    expect(fs.readFileSync(filePath, 'utf8')).toBe(before);
  });

  test.each(['DD_API_KEY', 'DD_APP_KEY'])('throws without calling Datadog when %s is unset', async (key) => {
    const filePath = writeDefinition(definition);
    delete process.env[key];

    await expect(applySynthetic(filePath)).rejects.toThrow(key);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
