// ABOUTME: Applies one committed Datadog Synthetics test definition (datadog/synthetics/*.json) through the v1 API.
// ABOUTME: Updates the test when the file has a public_id; otherwise creates it and writes the new public_id back.

'use strict';

const fs = require('fs');

const SYNTHETICS_API = 'https://api.datadoghq.com/api/v1/synthetics/tests/api';
const REQUEST_TIMEOUT_MS = 30000;

/**
 * Create or update the Datadog Synthetics API test described by a JSON file.
 * Requires DD_API_KEY and DD_APP_KEY. Throws when either is unset or Datadog rejects the request.
 *
 * @param {string} filePath - Path to a Synthetics test definition JSON file
 * @returns {Promise<string>} The test's public_id
 */
async function applySynthetic(filePath) {
  for (const key of ['DD_API_KEY', 'DD_APP_KEY']) {
    if (!process.env[key]) throw new Error(`${key} is not set`);
  }

  const { public_id: publicId, ...definition } = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const url = publicId ? `${SYNTHETICS_API}/${publicId}` : SYNTHETICS_API;
  const method = publicId ? 'PUT' : 'POST';

  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      'DD-API-KEY': process.env.DD_API_KEY,
      'DD-APPLICATION-KEY': process.env.DD_APP_KEY,
    },
    body: JSON.stringify(definition),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Datadog ${method} ${url} returned ${response.status}: ${text}`);
  }

  if (publicId) {
    console.log(`[synthetics] Updated test ${publicId} from ${filePath}`); // eslint-disable-line no-console
    return publicId;
  }

  const created = await response.json();
  fs.writeFileSync(filePath, `${JSON.stringify({ public_id: created.public_id, ...definition }, null, 2)}\n`);
  console.log(`[synthetics] Created test ${created.public_id}; wrote its public_id to ${filePath}`); // eslint-disable-line no-console
  return created.public_id;
}

if (require.main === module) {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('[synthetics] Usage: node src/apply-datadog-synthetic.js datadog/synthetics/<name>.json');
    process.exit(1);
  }
  applySynthetic(filePath).catch((err) => {
    console.error(`[synthetics] ${err.message}`);
    process.exit(1);
  });
}

module.exports = { applySynthetic };
