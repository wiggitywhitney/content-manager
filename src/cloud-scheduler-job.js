// ABOUTME: Creates or updates the Cloud Scheduler job that dispatches daily-sync at each slot time.
// ABOUTME: Reads the GitHub token from Secret Manager and never puts it in a process argument or log.
'use strict';

const { execFile } = require('child_process');

const PROJECT = 'demoo-ooclock';
const LOCATION = 'us-central1';
const JOB_ID = 'content-manager-daily-sync';
const JOB_NAME = `projects/${PROJECT}/locations/${LOCATION}/jobs/${JOB_ID}`;
const SCHEDULER_API = 'https://cloudscheduler.googleapis.com/v1';
const TOKEN_SECRET = 'github-token-content-manager-dispatch';
const DISPATCH_URI = 'https://api.github.com/repos/wiggitywhitney/content-manager/actions/workflows/daily-sync.yml/dispatches';
// Morning, midday, and evening slots in UTC. One job is billed once no matter how often it fires.
const SCHEDULE = '17 13,17,21 * * *';
const UPDATE_MASK = 'description,schedule,timeZone,httpTarget,retryConfig,attemptDeadline';

/**
 * Build the Cloud Scheduler job resource.
 *
 * The token ends up in httpTarget.headers, which Cloud Scheduler stores in the job spec in
 * Google Cloud (readable by project viewers). It is never written to the local machine.
 *
 * @param {string} githubToken - Fine-grained PAT with Actions: write on this repository
 * @returns {object} Cloud Scheduler Job resource
 */
function buildJobBody(githubToken) {
  const token = (githubToken || '').trim();
  if (!token) {
    throw new Error(`GitHub dispatch token is empty. Create the ${TOKEN_SECRET} secret in Secret Manager first.`);
  }
  const dispatch = { ref: 'main', inputs: { trigger: 'cloud-scheduler' } };
  return {
    name: JOB_NAME,
    description: 'Dispatches the content-manager daily-sync workflow at each posting slot. GitHub creates scheduled runs hours late; dispatched runs start within seconds.',
    schedule: SCHEDULE,
    timeZone: 'Etc/UTC',
    // Retries stay within minutes so a retried dispatch still starts in its slot's UTC hour,
    // which is how the workflow identifies the slot. A duplicate run is safe: every run checks
    // whether a post already went out today, and overlapping runs queue.
    retryConfig: { retryCount: 3, minBackoffDuration: '30s', maxBackoffDuration: '300s' },
    attemptDeadline: '60s',
    httpTarget: {
      uri: DISPATCH_URI,
      httpMethod: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: Buffer.from(JSON.stringify(dispatch)).toString('base64'),
    },
  };
}

/**
 * Run a command and return its stdout. Secrets come back through stdout only; callers must
 * never pass a secret in `args`, because gcloud writes its arguments to local log files.
 */
function runCommand(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${cmd} ${args[0]} failed: ${(stderr || err.message).trim()}`));
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * Create the job if it doesn't exist, or update it if it does.
 *
 * @param {object} [deps]
 * @param {(cmd: string, args: string[]) => Promise<string>} [deps.runCommand]
 * @param {typeof fetch} [deps.fetchFn]
 * @param {(msg: string) => void} [deps.log]
 * @returns {Promise<'created'|'updated'>}
 */
async function applyJob({ runCommand: run = runCommand, fetchFn = fetch, log = console.log } = {}) { // eslint-disable-line no-console
  log(`[cloud-scheduler] Reading ${TOKEN_SECRET} from Secret Manager...`);
  const githubToken = await run('gcloud', ['secrets', 'versions', 'access', 'latest', `--secret=${TOKEN_SECRET}`, `--project=${PROJECT}`]);
  const job = buildJobBody(githubToken);

  log('[cloud-scheduler] Getting a Google Cloud access token...');
  const accessToken = (await run('gcloud', ['auth', 'print-access-token'])).trim();
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'x-goog-user-project': PROJECT,
  };

  log(`[cloud-scheduler] Looking up ${JOB_NAME}...`);
  const existing = await fetchFn(`${SCHEDULER_API}/${JOB_NAME}`, { method: 'GET', headers });
  if (existing.status !== 404 && !existing.ok) {
    throw new Error(`Cloud Scheduler job lookup failed with status ${existing.status}: ${await existing.text()}`);
  }

  const exists = existing.ok;
  const url = exists
    ? `${SCHEDULER_API}/${JOB_NAME}?updateMask=${UPDATE_MASK}`
    : `${SCHEDULER_API}/projects/${PROJECT}/locations/${LOCATION}/jobs`;
  log(`[cloud-scheduler] ${exists ? 'Updating' : 'Creating'} the job (schedule "${SCHEDULE}" UTC)...`);
  const res = await fetchFn(url, { method: exists ? 'PATCH' : 'POST', headers, body: JSON.stringify(job) });
  if (!res.ok) {
    // The error body comes from Google and describes the request problem; the request body,
    // which holds the GitHub token, is never included.
    throw new Error(`Cloud Scheduler ${exists ? 'update' : 'create'} failed with status ${res.status}: ${await res.text()}`);
  }
  const saved = await res.json();
  log(`[cloud-scheduler] ${exists ? 'Updated' : 'Created'} ${saved.name} (state: ${saved.state})`);
  return exists ? 'updated' : 'created';
}

if (require.main === module) {
  applyJob().catch((err) => {
    console.error(`[cloud-scheduler] ${err.message}`); // eslint-disable-line no-console
    process.exit(1);
  });
}

module.exports = { buildJobBody, applyJob, JOB_NAME, JOB_ID, PROJECT, LOCATION, DISPATCH_URI, SCHEDULE, TOKEN_SECRET };
