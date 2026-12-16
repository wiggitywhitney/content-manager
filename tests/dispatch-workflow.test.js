// ABOUTME: Tests the Cloud Workflows definition that reads the GitHub token from Secret Manager
// ABOUTME: and dispatches daily-sync, including that no step can expose the token.
'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const workflowPath = path.join(__dirname, '../cloud/dispatch-daily-sync.workflow.yaml');
const raw = fs.readFileSync(workflowPath, 'utf8');
const definition = yaml.load(raw);
const steps = definition.main.steps;

function step(name) {
  const entry = steps.find(s => Object.keys(s)[0] === name);
  if (!entry) throw new Error(`step ${name} not found`);
  return entry[name];
}

describe('dispatch-daily-sync workflow', () => {
  test('reads the token with the Secret Manager connector from demoo-ooclock', () => {
    const getToken = step('get_token');
    expect(getToken.call).toBe('googleapis.secretmanager.v1.projects.secrets.versions.accessString');
    expect(getToken.args).toEqual({ secret_id: 'github-token-content-manager-dispatch', project_id: 'demoo-ooclock', version: 'latest' });
    expect(getToken.result).toBe('token');
  });

  test('POSTs the daily-sync dispatch with trigger=cloud-scheduler', () => {
    const post = step('dispatch').try;
    expect(post.call).toBe('http.post');
    expect(post.args.url).toBe('https://api.github.com/repos/wiggitywhitney/content-manager/actions/workflows/daily-sync.yml/dispatches');
    expect(post.args.body).toEqual({ ref: 'main', inputs: { trigger: 'cloud-scheduler' } });
    expect(post.args.headers).toEqual({
      Authorization: '${"Bearer " + token}',
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'content-manager-cloud-workflows',
    });
    expect(post.args.timeout).toBe(30);
  });

  test('retries only failures where GitHub did not process the request', () => {
    expect(step('dispatch').retry).toBe('${http.default_retry_non_idempotent}');
  });

  test('re-raises a GitHub failure with only the status code', () => {
    const except = step('dispatch').except;
    expect(except.as).toBe('e');
    const raiseStep = except.steps[0].report_status_only;
    expect(raiseStep.raise).toBe('${"GitHub dispatch failed with status " + string(default(map.get(e, "code"), "none"))}');
  });

  test('returns only the HTTP status code', () => {
    expect(step('done').return).toBe('${response.code}');
  });

  test('the token appears only in the Authorization header expression', () => {
    // Matches the `token` variable, not the word inside the secret's hyphenated name
    const tokenRefs = raw.split('\n').filter(line => /(^|[^-\w])token(?![-\w])/.test(line) && !line.trim().startsWith('#'));
    expect(tokenRefs.map(l => l.trim())).toEqual([
      'result: token',
      'Authorization: ${"Bearer " + token}',
    ]);
  });

  test('never logs or returns anything with sys.log', () => {
    expect(raw).not.toContain('sys.log');
  });
});
