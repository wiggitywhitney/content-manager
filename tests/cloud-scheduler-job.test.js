// ABOUTME: Tests the Cloud Scheduler job builder and applier that dispatches daily-sync on time,
// ABOUTME: including that the GitHub token never reaches a process argument or a log line.
'use strict';

const {
  buildJobBody,
  applyJob,
  JOB_NAME,
  DISPATCH_URI,
  SCHEDULE,
  TOKEN_SECRET,
} = require('../src/cloud-scheduler-job');

const FAKE_TOKEN = 'github_pat_FAKE_TOKEN_FOR_TESTS_0123456789';
const FAKE_ACCESS_TOKEN = 'ya29.FAKE_GCP_ACCESS_TOKEN';

function decodeBody(job) {
  return JSON.parse(Buffer.from(job.httpTarget.body, 'base64').toString('utf8'));
}

describe('buildJobBody', () => {
  const job = buildJobBody(FAKE_TOKEN);

  test('names the job in demoo-ooclock us-central1', () => {
    expect(job.name).toBe('projects/demoo-ooclock/locations/us-central1/jobs/content-manager-daily-sync');
    expect(JOB_NAME).toBe(job.name);
  });

  test('fires at all three slot times in UTC from one job', () => {
    expect(job.schedule).toBe('17 13,17,21 * * *');
    expect(SCHEDULE).toBe(job.schedule);
    expect(job.timeZone).toBe('Etc/UTC');
  });

  test('POSTs to the daily-sync workflow dispatch endpoint', () => {
    expect(job.httpTarget.uri).toBe('https://api.github.com/repos/wiggitywhitney/content-manager/actions/workflows/daily-sync.yml/dispatches');
    expect(DISPATCH_URI).toBe(job.httpTarget.uri);
    expect(job.httpTarget.httpMethod).toBe('POST');
  });

  test('sends GitHub the JSON headers and the token as a bearer token', () => {
    expect(job.httpTarget.headers).toEqual({
      Authorization: `Bearer ${FAKE_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    });
  });

  test('dispatches main with trigger=cloud-scheduler, base64-encoded', () => {
    expect(decodeBody(job)).toEqual({ ref: 'main', inputs: { trigger: 'cloud-scheduler' } });
  });

  test('retries a failed dispatch a few times within minutes, so the run stays in its slot hour', () => {
    expect(job.retryConfig).toEqual({ retryCount: 3, minBackoffDuration: '30s', maxBackoffDuration: '300s' });
    expect(job.attemptDeadline).toBe('60s');
  });

  test.each([undefined, '', '   '])('rejects a missing token (%p)', (token) => {
    expect(() => buildJobBody(token)).toThrow('GitHub dispatch token is empty');
  });

  test('trims the trailing newline gcloud prints after the secret', () => {
    expect(buildJobBody(`${FAKE_TOKEN}\n`).httpTarget.headers.Authorization).toBe(`Bearer ${FAKE_TOKEN}`);
  });
});

/**
 * Fake gcloud: returns the token for `secrets versions access` and an access token for
 * `auth print-access-token`, recording every argument list it receives.
 */
function makeRunCommand() {
  const calls = [];
  const runCommand = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === 'secrets') return `${FAKE_TOKEN}\n`;
    if (args[0] === 'auth') return `${FAKE_ACCESS_TOKEN}\n`;
    throw new Error(`unexpected command: ${cmd} ${args.join(' ')}`);
  };
  return { runCommand, calls };
}

function response(status, body = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

function makeFetch(getStatus) {
  const requests = [];
  const fetchFn = async (url, init = {}) => {
    requests.push({ url, ...init });
    if ((init.method || 'GET') === 'GET') return response(getStatus);
    return response(200, { name: JOB_NAME, state: 'ENABLED' });
  };
  return { fetchFn, requests };
}

describe('applyJob', () => {
  let logs;
  const log = (msg) => logs.push(msg);

  beforeEach(() => {
    logs = [];
  });

  test('reads the token from Secret Manager by name, with output captured', async () => {
    const { runCommand, calls } = makeRunCommand();
    const { fetchFn } = makeFetch(404);
    await applyJob({ runCommand, fetchFn, log });
    expect(calls).toContainEqual(['gcloud', 'secrets', 'versions', 'access', 'latest', `--secret=${TOKEN_SECRET}`, '--project=demoo-ooclock']);
    expect(TOKEN_SECRET).toBe('github-token-content-manager-dispatch');
  });

  test('never passes either token in a command argument or a log line', async () => {
    const { runCommand, calls } = makeRunCommand();
    const { fetchFn } = makeFetch(404);
    await applyJob({ runCommand, fetchFn, log });
    const everything = JSON.stringify(calls) + logs.join('\n');
    expect(everything).not.toContain(FAKE_TOKEN);
    expect(everything).not.toContain(FAKE_ACCESS_TOKEN);
  });

  test('creates the job when it does not exist', async () => {
    const { runCommand } = makeRunCommand();
    const { fetchFn, requests } = makeFetch(404);
    const result = await applyJob({ runCommand, fetchFn, log });
    const create = requests.find(r => r.method === 'POST');
    expect(create.url).toBe('https://cloudscheduler.googleapis.com/v1/projects/demoo-ooclock/locations/us-central1/jobs');
    expect(JSON.parse(create.body)).toEqual(buildJobBody(FAKE_TOKEN));
    expect(result).toBe('created');
  });

  test('updates every managed field when the job already exists', async () => {
    const { runCommand } = makeRunCommand();
    const { fetchFn, requests } = makeFetch(200);
    const result = await applyJob({ runCommand, fetchFn, log });
    const patch = requests.find(r => r.method === 'PATCH');
    expect(patch.url).toBe(`https://cloudscheduler.googleapis.com/v1/${JOB_NAME}?updateMask=description,schedule,timeZone,httpTarget,retryConfig,attemptDeadline`);
    expect(JSON.parse(patch.body)).toEqual(buildJobBody(FAKE_TOKEN));
    expect(requests.some(r => r.method === 'POST')).toBe(false);
    expect(result).toBe('updated');
  });

  test('authenticates to Cloud Scheduler with the gcloud access token and bills the project quota', async () => {
    const { runCommand } = makeRunCommand();
    const { fetchFn, requests } = makeFetch(404);
    await applyJob({ runCommand, fetchFn, log });
    for (const r of requests) {
      expect(r.headers.Authorization).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`);
      expect(r.headers['x-goog-user-project']).toBe('demoo-ooclock');
    }
  });

  test('fails with the status when Cloud Scheduler rejects the lookup', async () => {
    const { runCommand } = makeRunCommand();
    const { fetchFn } = makeFetch(403);
    await expect(applyJob({ runCommand, fetchFn, log })).rejects.toThrow('403');
  });

  test('fails with the status when the create call is rejected, without echoing the request body', async () => {
    const { runCommand } = makeRunCommand();
    const fetchFn = async (url, init = {}) => ((init.method || 'GET') === 'GET' ? response(404) : response(400, { error: { message: 'bad request' } }));
    const err = await applyJob({ runCommand, fetchFn, log }).catch(e => e);
    expect(err.message).toContain('400');
    expect(err.message).not.toContain(FAKE_TOKEN);
  });

  test('stops before calling Cloud Scheduler when the secret is empty', async () => {
    const runCommand = async (cmd, args) => (args[0] === 'secrets' ? '\n' : `${FAKE_ACCESS_TOKEN}\n`);
    const { fetchFn, requests } = makeFetch(404);
    await expect(applyJob({ runCommand, fetchFn, log })).rejects.toThrow('GitHub dispatch token is empty');
    expect(requests).toEqual([]);
  });
});
