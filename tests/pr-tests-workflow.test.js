// ABOUTME: Tests that the pull request test workflow runs both test suites without secrets.
// ABOUTME: Pull request code runs with whatever this workflow can read, so its access is checked here.
'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const workflowsDir = path.join(__dirname, '../.github/workflows');
const workflowPath = path.join(workflowsDir, 'pr-tests.yml');

describe('pull request test workflow', () => {
  let raw;
  let workflow;
  let jobs;

  beforeAll(() => {
    raw = fs.readFileSync(workflowPath, 'utf8');
    workflow = yaml.load(raw);
    jobs = Object.values(workflow.jobs);
  });

  test('is triggered only by pull_request, with no branch or path filter', () => {
    expect(workflow.on).toEqual({ pull_request: null });
  });

  test('can only read repository contents', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(jobs.map(job => job.permissions)).toEqual(jobs.map(() => undefined));
  });

  test('references no secrets', () => {
    expect(raw).not.toMatch(/\bsecrets\b/);
  });

  test('does not leave the GitHub token in the checkout', () => {
    const checkouts = jobs.map(job => job.steps.find(s => (s.uses || '').startsWith('actions/checkout@')));
    expect(checkouts.map(s => s.with)).toEqual(jobs.map(() => ({ 'persist-credentials': false })));
  });

  test('runs the unit tests on Node 22 after a clean install', () => {
    const { steps } = workflow.jobs['unit-tests'];
    expect(steps.find(s => (s.uses || '').startsWith('actions/setup-node@')).with['node-version']).toBe('22');
    expect(steps.map(s => s.run).filter(Boolean)).toEqual(['npm ci', 'npm test']);
  });

  test('installs bats and runs every bats file', () => {
    const commands = workflow.jobs['bats-tests'].steps.map(s => s.run).filter(Boolean);
    expect(commands).toEqual(['sudo apt-get update && sudo apt-get install -y bats', 'bats tests/*.bats']);
  });

  test('no step or job hides a failure or is skipped by a condition', () => {
    const units = [...jobs, ...jobs.flatMap(job => job.steps)];
    expect(units.filter(u => 'continue-on-error' in u || 'if' in u)).toEqual([]);
  });
});

describe('all workflows', () => {
  // pull_request_target runs with this repo's secrets while handling untrusted pull request code
  test('none uses the pull_request_target trigger', () => {
    const offenders = fs.readdirSync(workflowsDir)
      .filter(file => /\.ya?ml$/.test(file))
      .filter(file => JSON.stringify(yaml.load(fs.readFileSync(path.join(workflowsDir, file), 'utf8')).on).includes('pull_request_target'));
    expect(offenders).toEqual([]);
  });
});
