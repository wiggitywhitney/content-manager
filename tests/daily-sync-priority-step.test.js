// ABOUTME: Runs the daily-sync "Determine post priority" step's real bash with a stubbed node,
// ABOUTME: verifying each slot's posted-today gate, skip, and error branches end to end.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');

const repoRoot = path.join(__dirname, '..');
const workflow = yaml.load(fs.readFileSync(path.join(repoRoot, '.github/workflows/daily-sync.yml'), 'utf8'));
const priorityRun = workflow.jobs['daily-sync'].steps.find(s => s.id === 'priority').run;
const slotRun = workflow.jobs['daily-sync'].steps.find(s => s.id === 'slot').run;

const crons = workflow.on.schedule.map(s => s.cron);
const MORNING_CRON = crons.find(c => c.split(' ')[1] === '13');
const MIDDAY_CRON = crons.find(c => c.split(' ')[1] === '17');
const EVENING_CRON = crons.find(c => c.split(' ')[1] === '21');

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'priority-step-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function readOutputs(outputFile) {
  const outputs = {};
  for (const line of fs.readFileSync(outputFile, 'utf8').split('\n').filter(Boolean)) {
    const [key, value] = line.split('=');
    outputs[key] = value; // last write wins, matching GitHub's GITHUB_OUTPUT handling
  }
  return outputs;
}

/**
 * Run the Determine slot step's real bash, as the workflow does before the priority step.
 * A stub `gh` answers the run lookup with utcHour (the run's creation hour) and logs its calls.
 */
function runSlotStep({ schedule, trigger, utcHour }) {
  const binDir = path.join(tmpDir, 'slot-bin');
  fs.mkdirSync(binDir);
  const ghLog = path.join(tmpDir, 'gh-calls.log');
  const ghStub = [
    '#!/usr/bin/env bash',
    `echo "$*" >> "${ghLog}"`,
    `if [ "$1" = "api" ] && [ "$2" = "repos/wiggitywhitney/content-manager/actions/runs/12345" ]; then echo "${utcHour}"; exit 0; fi`,
    'echo "unexpected gh call: $*" >&2; exit 1',
  ].join('\n');
  fs.writeFileSync(path.join(binDir, 'gh'), ghStub, { mode: 0o755 });

  const outputFile = path.join(tmpDir, 'slot-output');
  fs.writeFileSync(outputFile, '');
  const result = spawnSync('bash', ['-e', '-c', slotRun], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      GITHUB_OUTPUT: outputFile,
      GITHUB_EVENT_SCHEDULE: schedule,
      DISPATCH_TRIGGER: trigger,
      GITHUB_REPOSITORY: 'wiggitywhitney/content-manager',
      GITHUB_RUN_ID: '12345',
      GH_TOKEN: 'fake-token',
    },
  });
  const ghCalls = fs.existsSync(ghLog) ? fs.readFileSync(ghLog, 'utf8') : '';
  return { status: result.status, slot: readOutputs(outputFile).slot, stderr: result.stderr, ghCalls };
}

/**
 * Run the Determine slot step, then the priority step with a stub `node` on PATH.
 * catchUp: what `node src/evening-catch-up.js` prints ('catch_up' | 'skip'), or 'error' to exit 1.
 * The social-queue probe (`node -e ...`) always reports 'pending'.
 */
function runPriorityStep({ schedule, catchUp, twoPosts = 'false', trigger = '', utcHour = '13' }) {
  const slotResult = runSlotStep({ schedule, trigger, utcHour });
  if (slotResult.status !== 0) {
    throw new Error(`Determine slot step failed: ${slotResult.stderr}`);
  }
  const binDir = path.join(tmpDir, 'bin');
  fs.mkdirSync(binDir);
  const callLog = path.join(tmpDir, 'node-calls.log');
  const stub = [
    '#!/usr/bin/env bash',
    `echo "$*" >> "${callLog}"`,
    'if [ "$1" = "src/evening-catch-up.js" ]; then',
    `  if [ "${catchUp}" = "error" ]; then echo "boom" >&2; exit 1; fi`,
    `  printf '%s' "${catchUp}"; exit 0`,
    'fi',
    "printf 'pending'",
  ].join('\n');
  fs.writeFileSync(path.join(binDir, 'node'), stub, { mode: 0o755 });

  const outputFile = path.join(tmpDir, 'github-output');
  fs.writeFileSync(outputFile, '');
  const result = spawnSync('bash', ['-e', '-c', priorityRun], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      GITHUB_OUTPUT: outputFile,
      SLOT: slotResult.slot,
      TWO_POSTS_PER_DAY: twoPosts,
    },
  });

  const outputs = readOutputs(outputFile);
  const nodeCalls = fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8') : '';
  return { status: result.status, outputs, nodeCalls, stdout: result.stdout };
}

describe('Determine post priority step (single-post mode)', () => {
  test('evening run with no managed post today catches up as the morning slot', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: EVENING_CRON, catchUp: 'catch_up' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('false');
    expect(outputs.is_morning_slot).toBe('true');
    expect(nodeCalls).toContain('src/evening-catch-up.js evening');
  });

  test('evening run after a managed post today skips', () => {
    const { status, outputs } = runPriorityStep({ schedule: EVENING_CRON, catchUp: 'skip' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('true');
    expect(outputs.is_morning_slot).toBe('false');
  });

  test('evening run whose posted-today check errors fails the step without deciding to skip or post', () => {
    const { status, outputs } = runPriorityStep({ schedule: EVENING_CRON, catchUp: 'error' });
    expect(status).not.toBe(0);
    expect(outputs.skip_run).toBeUndefined();
  });

  test('midday run with no managed post today catches up as the morning slot', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: MIDDAY_CRON, catchUp: 'catch_up' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('false');
    expect(outputs.is_morning_slot).toBe('true');
    expect(nodeCalls).toContain('src/evening-catch-up.js midday');
  });

  test('midday run after a managed post today skips', () => {
    const { status, outputs } = runPriorityStep({ schedule: MIDDAY_CRON, catchUp: 'skip' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('true');
  });

  test('midday run whose posted-today check errors fails the step', () => {
    const { status, outputs } = runPriorityStep({ schedule: MIDDAY_CRON, catchUp: 'error' });
    expect(status).not.toBe(0);
    expect(outputs.skip_run).toBeUndefined();
  });

  test('morning run with no managed post today posts as the morning slot after checking', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: MORNING_CRON, catchUp: 'catch_up' });
    expect(status).toBe(0);
    expect(outputs.is_morning_slot).toBe('true');
    expect(outputs.skip_run).toBe('false');
    expect(nodeCalls).toContain('src/evening-catch-up.js morning');
  });

  test('morning run delayed past a midday catch-up skips, so neither posting step runs', () => {
    const { status, outputs } = runPriorityStep({ schedule: MORNING_CRON, catchUp: 'skip' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('true');
  });

  test('morning run whose posted-today check errors fails the step', () => {
    const { status, outputs } = runPriorityStep({ schedule: MORNING_CRON, catchUp: 'error' });
    expect(status).not.toBe(0);
    expect(outputs.skip_run).toBeUndefined();
  });

  test('manual run (no schedule) skips when a managed post already went out today', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: '', catchUp: 'skip' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('true');
    expect(nodeCalls).toContain('src/evening-catch-up.js manual');
  });

  test('manual run (no schedule) with no managed post today posts as the morning slot', () => {
    const { status, outputs } = runPriorityStep({ schedule: '', catchUp: 'catch_up' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('false');
    expect(outputs.is_morning_slot).toBe('true');
  });
});

describe('Determine post priority step (two-post mode)', () => {
  test('morning run posts as the morning slot without consulting the catch-up check', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: MORNING_CRON, catchUp: 'error', twoPosts: 'true' });
    expect(status).toBe(0);
    expect(outputs.is_morning_slot).toBe('true');
    expect(outputs.skip_run).toBe('false');
    expect(nodeCalls).not.toContain('src/evening-catch-up.js');
  });

  test('evening run posts as the evening slot without consulting the catch-up check', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: EVENING_CRON, catchUp: 'error', twoPosts: 'true' });
    expect(status).toBe(0);
    expect(outputs.is_morning_slot).toBe('false');
    expect(outputs.skip_run).toBe('false');
    expect(nodeCalls).not.toContain('src/evening-catch-up.js');
  });

  test('manual run (no schedule) posts as the morning slot without consulting the catch-up check', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: '', catchUp: 'error', twoPosts: 'true' });
    expect(status).toBe(0);
    expect(outputs.is_morning_slot).toBe('true');
    expect(outputs.skip_run).toBe('false');
    expect(nodeCalls).not.toContain('src/evening-catch-up.js');
  });

  test('midday run skips without posting or consulting the catch-up check', () => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: MIDDAY_CRON, catchUp: 'error', twoPosts: 'true' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('true');
    expect(nodeCalls).not.toContain('src/evening-catch-up.js');
  });

  test('Cloud Scheduler evening dispatch posts as the evening slot', () => {
    const { status, outputs } = runPriorityStep({ schedule: '', trigger: 'cloud-scheduler', utcHour: '21', catchUp: 'error', twoPosts: 'true' });
    expect(status).toBe(0);
    expect(outputs.is_morning_slot).toBe('false');
    expect(outputs.skip_run).toBe('false');
  });
});

describe('Determine post priority step (Cloud Scheduler dispatches, single-post mode)', () => {
  test.each([
    ['13', 'morning'],
    ['17', 'midday'],
    ['21', 'evening'],
  ])('dispatch at %s UTC checks posted-today as the %s slot', (utcHour, slot) => {
    const { status, outputs, nodeCalls } = runPriorityStep({ schedule: '', trigger: 'cloud-scheduler', utcHour, catchUp: 'catch_up' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('false');
    expect(outputs.is_morning_slot).toBe('true');
    expect(nodeCalls).toContain(`src/evening-catch-up.js ${slot}`);
  });

  test('dispatch at 17 UTC skips when the morning dispatch already posted', () => {
    const { status, outputs } = runPriorityStep({ schedule: '', trigger: 'cloud-scheduler', utcHour: '17', catchUp: 'skip' });
    expect(status).toBe(0);
    expect(outputs.skip_run).toBe('true');
  });

  test('cron and manual runs never look up the run record', () => {
    expect(runSlotStep({ schedule: MORNING_CRON, trigger: '', utcHour: '13' }).ghCalls).toBe('');
    fs.rmSync(path.join(tmpDir, 'slot-bin'), { recursive: true });
    expect(runSlotStep({ schedule: '', trigger: 'manual', utcHour: '13' }).ghCalls).toBe('');
  });

  test('dispatch at an unexpected hour fails the Determine slot step', () => {
    const { status, slot, stderr } = runSlotStep({ schedule: '', trigger: 'cloud-scheduler', utcHour: '14' });
    expect(status).not.toBe(0);
    expect(slot).toBeUndefined();
    expect(stderr).toContain('matches no slot');
  });
});
