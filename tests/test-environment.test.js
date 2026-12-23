// ABOUTME: Tests that test runs can report to Datadog without the code under test sending metrics,
// ABOUTME: and that the integration and e2e scripts keep a NODE_OPTIONS value set by the caller.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const pkg = require('../package.json');

describe('Datadog API key in unit tests', () => {
  // src/ sends real metrics whenever DD_API_KEY is set, so a test run holding a key for test
  // reporting would otherwise submit made-up post results.
  test('is removed by a setup file that Jest runs before every test file', () => {
    expect(pkg.jest.setupFiles).toEqual(['<rootDir>/tests/setup/remove-datadog-key.js']);
    process.env.DD_API_KEY = 'test-key';
    jest.isolateModules(() => require('./setup/remove-datadog-key'));
    expect(process.env.DD_API_KEY).toBeUndefined();
  });
});

describe.each(['test:integration', 'test:e2e'])('npm run %s', (script) => {
  let binDir;

  beforeEach(() => {
    binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'npx-stub-'));
    // Stands in for npx so the script's environment is observed without running a live suite
    fs.writeFileSync(path.join(binDir, 'npx'), '#!/bin/sh\nprintf "%s" "$NODE_OPTIONS"\n', { mode: 0o755 });
  });

  afterEach(() => {
    fs.rmSync(binDir, { recursive: true, force: true });
  });

  function nodeOptionsSeenByJest(nodeOptions) {
    const env = { PATH: `${binDir}:/usr/bin:/bin` };
    if (nodeOptions !== undefined) env.NODE_OPTIONS = nodeOptions;
    const result = spawnSync('sh', ['-c', pkg.scripts[script]], { env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    return result.stdout.trim().split(/\s+/);
  }

  test('keeps an existing NODE_OPTIONS value', () => {
    expect(nodeOptionsSeenByJest('-r dd-trace/ci/init')).toEqual(['--experimental-vm-modules', '-r', 'dd-trace/ci/init']);
  });

  test('still enables VM modules when NODE_OPTIONS is unset', () => {
    expect(nodeOptionsSeenByJest(undefined)).toEqual(['--experimental-vm-modules']);
  });
});
