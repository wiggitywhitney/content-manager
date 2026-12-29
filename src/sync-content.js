// ABOUTME: Daily career content sync — reads the live production spreadsheet and creates/updates Micro.blog posts.
// ABOUTME: Handles post creation, updates, deletions, archive posts, orphan cleanup, and About page updates.
const { google } = require('googleapis');
const https = require('https');
const { CATEGORY_PAGES } = require('./config/category-pages');
const { updateAboutPage } = require('./update-about-page');
const { fetchThumbnail } = require('./fetch-thumbnail');

const MICROPUB_MEDIA_ENDPOINT = 'https://micro.blog/micropub/media';

// Rate limiting for Google Sheets writes (60 writes/min quota)
// 1500ms = 40 writes/min = 67% of limit with 33% buffer
const SHEETS_WRITE_DELAY_MS = 1500;

// Spreadsheet configuration
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1E10fSvDbcDdtNNtDQ9QtydUXSBZH2znY6ztIxT4fwVs';
const SHEET_NAME = process.env.SHEET_NAME || 'Sheet1';
const HISTORICAL_TAB_NAME = process.env.HISTORICAL_TAB_NAME || '2024 & earlier';
const RANGE = process.env.SHEET_RANGE || `${SHEET_NAME}!A:K`; // Name, Type, Show, Date, Location, Confirmed, Link, Micro.blog URL, Micro.blog Posted At, Highlight, Highlight Priority

// Dry-run mode: when enabled, logs actions without making actual API calls
// Defaults to true (safe) unless explicitly disabled with DRY_RUN=false
const DRY_RUN = (process.env.DRY_RUN ?? 'true').toLowerCase() !== 'false';

// ============================================================================
// Error Classification & Recovery
// ============================================================================
//
// ERROR HANDLING & RECOVERY BEHAVIOR:
//
// 1. AUTHENTICATION ERRORS (AUTH):
//    - Causes: Missing/invalid GOOGLE_SERVICE_ACCOUNT_JSON, wrong permissions
//    - Behavior: Log error, NO RETRY, exit immediately
//    - Recovery: Fix credentials/permissions, run script again
//
// 2. NETWORK ERRORS (NETWORK):
//    - Causes: DNS failure, connection timeout, connection refused
//    - Behavior: Retry up to 3 times with exponential backoff (1s → 2s → 4s)
//    - Recovery: Automatic retry, waits for network to recover
//
// 3. API RATE LIMIT (API_RATE_LIMIT):
//    - Causes: Google API quota exceeded (rare with hourly schedule)
//    - Behavior: Retry up to 3 times with exponential backoff
//    - Recovery: Automatic retry, waits for quota to reset
//
// 4. DATA ERRORS (DATA):
//    - Causes: Invalid JSON, unexpected spreadsheet format
//    - Behavior: Log error, NO RETRY, exit immediately
//    - Recovery: Fix data format issue, run script again
//
// 5. UNKNOWN ERRORS:
//    - Causes: Unexpected/unclassified errors
//    - Behavior: Log error with details, NO RETRY, exit immediately
//    - Recovery: Investigate logs, fix root cause, run script again
//
// ============================================================================

/**
 * Error types for classification
 */
const ErrorType = {
  AUTH: 'AUTH',           // Authentication/credentials issues
  NETWORK: 'NETWORK',     // Network connectivity problems
  API_RATE_LIMIT: 'API_RATE_LIMIT',  // API quota/rate limit exceeded
  DATA: 'DATA',           // Unexpected data format or parsing issues
  UNKNOWN: 'UNKNOWN'      // Unclassified errors
};

/**
 * Classify an error by type
 * @param {Error} error - The error to classify
 * @returns {Object} - { type: ErrorType, message: string, shouldRetry: boolean }
 */
function classifyError(error) {
  const errorMessage = error.message || '';
  const errorCode = error.code;

  // Authentication errors
  if (errorMessage.includes('GOOGLE_SERVICE_ACCOUNT_JSON') ||
      errorMessage.includes('invalid_grant') ||
      errorMessage.includes('Invalid Credentials') ||
      errorCode === 'EAUTH') {
    return {
      type: ErrorType.AUTH,
      message: 'Authentication failed. Check GOOGLE_SERVICE_ACCOUNT_JSON environment variable and service account permissions.',
      shouldRetry: false  // No point retrying auth errors
    };
  }

  // Network errors (including transient server errors)
  const httpStatus = error.response?.status;
  if (errorCode === 'ENOTFOUND' ||
      errorCode === 'ECONNREFUSED' ||
      errorCode === 'ETIMEDOUT' ||
      errorCode === 'ECONNRESET' ||
      errorMessage.includes('network') ||
      errorMessage.includes('timeout') ||
      httpStatus === 500 ||  // Internal Server Error (transient)
      httpStatus === 503 ||  // Service Unavailable (transient)
      httpStatus === 504) {  // Gateway Timeout (transient)
    return {
      type: ErrorType.NETWORK,
      message: 'Network error occurred. Will retry with exponential backoff.',
      shouldRetry: true
    };
  }

  // API rate limit errors
  if (error.response?.status === 429 ||
      errorMessage.includes('rate limit') ||
      errorMessage.includes('quota exceeded')) {
    return {
      type: ErrorType.API_RATE_LIMIT,
      message: 'API rate limit exceeded. Will retry with longer delay.',
      shouldRetry: true
    };
  }

  // Data/parsing errors
  if (errorMessage.includes('JSON') ||
      errorMessage.includes('parse') ||
      errorMessage.includes('Unexpected token')) {
    return {
      type: ErrorType.DATA,
      message: 'Data parsing error. Check spreadsheet format and service account response.',
      shouldRetry: false
    };
  }

  // Unknown error
  return {
    type: ErrorType.UNKNOWN,
    message: `Unexpected error: ${errorMessage}`,
    shouldRetry: false
  };
}

// ============================================================================
// Retry Logic
// ============================================================================

/**
 * Retry configuration
 */
const retryConfig = {
  maxRetries: 3,
  initialDelayMs: 1000,  // Start with 1 second
  maxDelayMs: 30000,     // Cap at 30 seconds
  backoffMultiplier: 2   // Double the delay each time
};

/**
 * Sleep for specified milliseconds
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise} - Resolves after delay
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Execute a function with retry logic and exponential backoff
 * @param {Function} fn - Async function to execute
 * @param {string} operationName - Name of operation for logging
 * @returns {Promise} - Result of function or throws after max retries
 */
async function withRetry(fn, operationName) {
  let lastError;

  for (let attempt = 1; attempt <= retryConfig.maxRetries; attempt++) {
    try {
      log(`${operationName}: Attempt ${attempt}/${retryConfig.maxRetries}`, 'DEBUG');
      return await fn();
    } catch (error) {
      lastError = error;
      const errorInfo = classifyError(error);

      // Don't retry if error type shouldn't be retried
      if (!errorInfo.shouldRetry) {
        log(`${operationName}: Error not retryable [${errorInfo.type}]`, 'ERROR');
        throw error;
      }

      // Don't retry if we've exhausted attempts
      if (attempt === retryConfig.maxRetries) {
        log(`${operationName}: Max retries (${retryConfig.maxRetries}) exceeded`, 'ERROR');
        throw error;
      }

      // Calculate delay with exponential backoff, Retry-After header support, and jitter
      const baseDelay = retryConfig.initialDelayMs * Math.pow(retryConfig.backoffMultiplier, attempt - 1);

      // Check for server-provided Retry-After header (in seconds)
      const retryAfterHeader = error.response?.headers?.['retry-after'] ||
                               error.response?.headers?.['Retry-After'];
      const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : null;

      // Use the larger of exponential backoff or server hint
      const candidateDelay = retryAfterMs ? Math.max(baseDelay, retryAfterMs) : baseDelay;

      // Add jitter (up to 10% random variance) to avoid thundering herd
      const jitter = Math.floor(candidateDelay * 0.1 * Math.random());
      const delay = Math.min(candidateDelay + jitter, retryConfig.maxDelayMs);

      log(
        `${operationName}: Attempt ${attempt} failed [${errorInfo.type}]. Retrying in ${delay}ms...`,
        'WARN',
        {
          attempt,
          maxRetries: retryConfig.maxRetries,
          errorType: errorInfo.type,
          retryDelayMs: delay,
          retryAfterMs: retryAfterMs || undefined
        }
      );

      await sleep(delay);
    }
  }

  // Should never reach here, but just in case
  throw lastError;
}

// ============================================================================
// Logging System
// ============================================================================

/**
 * Log levels (numeric for comparison)
 */
const LogLevel = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3
};

/**
 * Logger configuration
 */
const logConfig = {
  // Minimum level to display (from env var or default to INFO)
  // Note: Must check for undefined explicitly since DEBUG = 0 is falsy
  minLevel: process.env.LOG_LEVEL && LogLevel[process.env.LOG_LEVEL] !== undefined
    ? LogLevel[process.env.LOG_LEVEL]
    : LogLevel.INFO,
  // Output format: 'pretty' or 'json' (normalized to lowercase)
  format: (process.env.LOG_FORMAT || 'pretty').toLowerCase()
};

/**
 * Format timestamp for logging
 * @returns {string} - ISO 8601 timestamp for JSON, formatted for pretty
 */
function formatTimestamp(format = 'pretty') {
  const now = new Date();
  if (format === 'json') {
    return now.toISOString();
  }
  // Pretty format: [YYYY-MM-DD HH:MM:SS]
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `[${year}-${month}-${day} ${hours}:${minutes}:${seconds}]`;
}

/**
 * Enhanced logging function with level filtering and structured data support
 * @param {string} message - Log message
 * @param {string} level - Log level (DEBUG, INFO, WARN, ERROR)
 * @param {Object} data - Optional structured data to include
 */
function log(message, level = 'INFO', data = null) {
  const levelValue = LogLevel[level];

  // Filter out logs below minimum level
  if (levelValue < logConfig.minLevel) {
    return;
  }

  // Route WARN/ERROR to stderr, INFO/DEBUG to stdout
  const output = (levelValue >= LogLevel.WARN) ? console.error : console.log;

  if (logConfig.format === 'json') {
    // Structured JSON logging for CI/production
    const logEntry = {
      timestamp: formatTimestamp('json'),
      level: level,
      message: message
    };

    // Include any additional structured data
    if (data) {
      logEntry.data = data;
    }

    output(JSON.stringify(logEntry));
  } else {
    // Pretty formatted logging for local development
    output(`${formatTimestamp('pretty')} ${level}: ${message}`);

    // If structured data provided, pretty print it
    if (data) {
      output('  Data:', JSON.stringify(data, null, 2));
    }
  }
}

/**
 * Determine whether a row should have a thumbnail image attached.
 * Returns true for Video, Podcast, Presentations with a link, and Guest posts with a link.
 * Accepts both "Presentations" (plural) and "Presentation" (singular spreadsheet typo).
 * Tanzu Tuesday videos are excluded — their thumbnails are unwanted in the photos tab.
 *
 * @param {Object} row - Parsed spreadsheet row
 * @returns {boolean}
 */
function needsImage(row) {
  const { type, link, show } = row;
  if (show && show.includes('Tanzu Tuesday')) return false;
  if (type === 'Video' || type === 'Podcast') return true;
  if ((type === 'Presentations' || type === 'Presentation') && link) return true;
  if (type === 'Guest' && link) return true;
  return false;
}

/**
 * Upload an image buffer to the micro.blog Micropub media endpoint.
 * Returns the hosted URL of the uploaded image.
 *
 * @param {Buffer} buffer - Image data
 * @param {string} token - micro.blog app token
 * @returns {Promise<string>} Hosted image URL
 */
async function uploadImageToMediaEndpoint(buffer, token) {
  const formData = new FormData();
  formData.append('file', new Blob([buffer], { type: 'image/jpeg' }), 'thumbnail.jpg');

  const res = await fetch(MICROPUB_MEDIA_ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });

  if (res.status !== 201 && res.status !== 202) {
    const body = await res.text();
    throw new Error(`Media upload failed (${res.status}): ${body}`);
  }

  const data = await res.json();
  if (!data.url) throw new Error('Media upload response has no url field');
  return data.url;
}

/**
 * Writes Micro.blog URL to Column H and (when posting a new URL) a timestamp to Column I.
 * Column I ("Micro.blog Posted At") is used by the social posting guard to detect whether
 * career content ran today. It is only written when a real URL is provided; clearing a URL
 * (passing an empty string) does not update the timestamp.
 *
 * @param {Object} sheets - Google Sheets API client
 * @param {string} spreadsheetId - Spreadsheet ID
 * @param {string} tabName - Tab name (e.g. "Sheet1" or "2024 & earlier")
 * @param {number} rowIndex - 1-based row index (matches spreadsheet row numbers)
 * @param {string} url - Micro.blog post URL from Location header, or '' to clear
 * @param {boolean} [isNewPost=false] - Set true only for new post creation. URL repairs,
 *   reconciliations, and clears must not set this flag, as they would mislead the social
 *   posting guard into thinking career content was published today.
 * @returns {Promise<boolean>} - True if successful, false otherwise
 */
async function writeUrlToSpreadsheet(sheets, spreadsheetId, tabName, rowIndex, url, isNewPost = false) {
  try {
    if (DRY_RUN) {
      log(`[DRY-RUN] Would write URL to ${tabName} row ${rowIndex}: ${url || '(clear)'}`, 'INFO');
      return true;
    }

    const writes = [
      withRetry(
        () => sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${tabName}!H${rowIndex}`,
          valueInputOption: 'USER_ENTERED',
          resource: { values: [[url]] }
        }),
        `Write URL to ${tabName} row ${rowIndex}`
      )
    ];

    // Write timestamp to Column I only for genuinely new posts, not repairs or clears
    if (isNewPost && url) {
      const postedAt = new Date().toISOString();
      writes.push(
        withRetry(
          () => sheets.spreadsheets.values.update({
            spreadsheetId,
            range: `${tabName}!I${rowIndex}`,
            valueInputOption: 'USER_ENTERED',
            resource: { values: [[postedAt]] }
          }),
          `Write posted-at timestamp to ${tabName} row ${rowIndex}`
        )
      );
    }

    await Promise.all(writes);
    log(`Wrote URL to ${tabName} row ${rowIndex}: ${url || '(cleared)'}`, 'DEBUG');
    return true;
  } catch (error) {
    // Don't fail entire sync if write fails (after retries exhausted)
    log(`Failed to write URL to ${tabName} row ${rowIndex}: ${error.message}`, 'WARN');
    return false;
  }
}

/**
 * Parse a raw spreadsheet row into a structured content object
 * @param {Array} row - Raw row data from Google Sheets
 * @param {number} rowIndex - Original row index (for debugging)
 * @returns {Object|null} - Parsed content object or null if header row
 */
function parseRow(row, rowIndex, isHeaderRow = false) {
  // Handle header row (column names)
  if (isHeaderRow || (row[0] === 'Name' && row[1] === 'Type' && row[2] === 'Show')) {
    return null;
  }

  // Extract fields by column position (A-K)
  const [name, type, show, date, location, confirmed, link, microblogUrl, , rawHighlight, rawPriority] = row;

  // Normalize spreadsheet type variants to canonical values
  let normalizedType = (type || '').trim();
  if (normalizedType === 'Presentation') {
    normalizedType = 'Presentations';
  } else if (normalizedType === 'Video - Livestream' || normalizedType.toLowerCase() === 'edited video') {
    normalizedType = 'Video';
  }

  const parsedPriority = parseInt(rawPriority, 10);

  // Return structured object
  return {
    name: (name || '').trim(),
    type: normalizedType,
    show: (show || '').trim(),
    date: (date || '').trim(),
    location: (location || '').trim(),
    confirmed: (confirmed || '').trim(),
    link: (link || '').trim(),
    microblogUrl: (microblogUrl || '').trim(),  // Column H
    highlight: (rawHighlight || '').trim().toLowerCase() === 'yes',  // Column J
    highlightPriority: isNaN(parsedPriority) ? null : parsedPriority,  // Column K
    rowIndex: rowIndex + 1 // Convert to 1-based for readability (matches spreadsheet row numbers)
  };
}

/**
 * Validate a parsed content object
 * @param {Object} content - Parsed content object
 * @returns {Object} - Validation result { valid: boolean, reason?: string, isMonthHeader?: boolean }
 */
function validateContent(content) {
  const { name, type, date, link } = content;

  // Check if this is a month header row (Name filled, but required fields empty)
  const isMonthHeader = name && !type && !date && !link;
  if (isMonthHeader) {
    return { valid: false, isMonthHeader: true, reason: 'Month header row' };
  }

  // Check if row is completely empty
  if (!name && !type && !date && !link) {
    return { valid: false, reason: 'Empty row' };
  }

  // Validate required fields
  const missingFields = [];
  if (!name) missingFields.push('Name');
  if (!type) missingFields.push('Type');
  if (!date) missingFields.push('Date');

  // Link is required for all types EXCEPT Presentations (which can be listed without links)
  if (!link && type !== 'Presentations') {
    missingFields.push('Link');
  }

  if (missingFields.length > 0) {
    return { valid: false, reason: `Missing required fields: ${missingFields.join(', ')}` };
  }

  // Validate Type is one of the standard values
  const validTypes = ['Podcast', 'Video', 'Blog', 'Presentations', 'Guest'];
  if (!validTypes.includes(type)) {
    return { valid: false, reason: `Invalid Type: "${type}" (not in standard list)` };
  }

  // All validation passed
  return { valid: true };
}

/**
 * Check if URL has a non-title slug (timestamp or hash)
 * @param {string} url - Full Micro.blog post URL
 * @returns {boolean} - True if URL needs regeneration
 */
function isNonTitleUrl(url) {
  if (!url) return false;

  // Extract slug from URL format: /YYYY/MM/DD/slug.html
  const match = url.match(/\/(\d{4})\/(\d{2})\/(\d{2})\/(.+)\.html$/);
  if (!match) return false;

  const slug = match[4];

  // Pattern 1: All digits (timestamp URL like "130000")
  if (/^\d+$/.test(slug)) {
    return true;
  }

  // Pattern 2: Short hex hash (8 chars or less, no hyphens, like "8e237a", "100fa5")
  // Must not contain hyphens to avoid catching real title slugs
  if (slug.length <= 8 && /^[0-9a-f]+$/.test(slug) && !slug.includes('-')) {
    return true;
  }

  // Otherwise assume it's a proper title-based slug
  return false;
}

/**
 * Micro.blog's own fallback slug is the post's publish time of day as HHMMSS in
 * the blog's time zone. When it hands one back, recreating the post gets a time
 * slug again, so regenerating it only deletes and rebuilds the post on every
 * sync run (issue #138). The hour also depends on when the rebuild happens:
 * row 33 (dated 2025-04-17, published 12:00 UTC = 07:00 CDT) came back as
 * 070000 during daylight saving time and as 080000 after it ended. So the
 * fallback is matched within one hour of the publish time.
 */
const BLOG_TIME_ZONE = 'America/Chicago';

/**
 * Format an ISO timestamp as HHMMSS in the blog's time zone
 * @param {string} isoTimestamp - e.g. "2025-04-17T12:00:00Z"
 * @returns {string|null} - e.g. "070000", or null for an invalid timestamp
 */
function blogTimeOfDaySlug(isoTimestamp) {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BLOG_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find(p => p.type === type).value;
  return `${get('hour')}${get('minute')}${get('second')}`;
}

/**
 * Check whether a URL's slug is Micro.blog's time-of-day fallback for this row,
 * which a rebuild cannot fix
 * @param {string} url - Full Micro.blog post URL
 * @param {string} dateString - Spreadsheet date for the row (Column D)
 * @returns {boolean} - True when the slug is the publish time as HHMMSS in
 *   America/Chicago, give or take one hour
 */
function isTimeOfDayFallbackSlug(url, dateString) {
  if (!url) return false;

  const match = url.match(/\/(\d{4})\/(\d{2})\/(\d{2})\/(\d{6})\.html$/);
  if (!match) return false;

  const publishedDate = parseDateToISO(dateString);
  if (!publishedDate) return false;

  const publishedMs = new Date(publishedDate).getTime();
  const ONE_HOUR_MS = 60 * 60 * 1000;
  return [-1, 0, 1].some(hours =>
    match[4] === blogTimeOfDaySlug(new Date(publishedMs + hours * ONE_HOUR_MS).toISOString())
  );
}

/**
 * Pick the rows whose posts should be deleted and recreated to get a title slug.
 * Skips rows whose slug is Micro.blog's time-of-day fallback, because a rebuild
 * returns the same slug.
 * @param {Array<Object>} rows - Parsed spreadsheet rows
 * @returns {{ toRegenerate: Array<Object>, unfixable: Array<Object> }}
 */
function selectRowsToRegenerate(rows) {
  const toRegenerate = [];
  const unfixable = [];
  for (const row of rows) {
    if (!row.microblogUrl || !isNonTitleUrl(row.microblogUrl)) continue;
    if (isTimeOfDayFallbackSlug(row.microblogUrl, row.date)) {
      unfixable.push(row);
    } else {
      toRegenerate.push(row);
    }
  }
  return { toRegenerate, unfixable };
}

/**
 * Format post content with keynote prefix and show name
 * Format: `[Keynote] Show Name: [Title](url)` or `Show Name: [Title](url)`
 * @param {Object} content - Parsed content object
 * @returns {string} - Formatted post content
 */
function formatPostContent(content) {
  const { name, type, show, link, confirmed } = content;

  // Determine show name from Column C (Show)
  let showName = '';
  if (show) {
    showName = show;
  } else if (type === 'Podcast') {
    // Default to "Software Defined Interviews" only if Show column is empty
    showName = 'Software Defined Interviews';
  }

  // Check if this is a keynote (Column F contains "KEYNOTE", case-insensitive)
  const isKeynote = confirmed && confirmed.toUpperCase().includes('KEYNOTE');

  // Build the formatted content
  let content_text = '';

  // Add keynote prefix if applicable
  if (isKeynote) {
    content_text = '[Keynote] ';
  }

  // Add show name if available
  if (showName) {
    content_text += `${showName}: `;
  }

  // Escape special Markdown characters in title to prevent broken links
  const safeTitle = String(name)
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

  // Add title (with or without link)
  if (link) {
    content_text += `[${safeTitle}](${link})`;
  } else {
    // No link - just show title (for Presentations without URLs)
    content_text += safeTitle;
  }

  return content_text;
}

/**
 * Create a post on Micro.blog via Micropub API
 * @param {Object} content - Content object with name, type, date, link, etc.
 * @param {string} postContent - Formatted post content
 * @param {string} publishedDate - ISO 8601 published date
 * @param {string|null} [photoUrl] - Hosted image URL to attach as photo[], or null for no image
 * @returns {Promise<string>} - Post URL from Location header
 */
async function createMicroblogPost(content, postContent, publishedDate, photoUrl = null) {
  // Map content type to Micro.blog category
  const categoryMap = {
    'Podcast': 'Podcast',
    'Video': 'Video',
    'Blog': 'Blog',
    'Presentations': 'Presentations',
    'Guest': 'Guest'
  };
  const category = categoryMap[content.type];

  if (DRY_RUN) {
    log(`[DRY-RUN] Would create Micro.blog post:`, 'INFO');
    log(`  Title: ${content.name}`, 'INFO');
    log(`  Category: ${category ?? '(none)'}`, 'INFO');
    log(`  Published: ${publishedDate}`, 'INFO');
    log(`  Content: ${postContent.substring(0, 100)}...`, 'INFO');
    if (photoUrl) log(`  Photo: ${photoUrl}`, 'INFO');
    return `https://whitneylee.com/dry-run/${Date.now()}`;
  }

  const token = process.env.MICROBLOG_APP_TOKEN;
  if (!token) {
    throw new Error('MICROBLOG_APP_TOKEN environment variable not set');
  }

  // Build form-encoded request body
  const params = new URLSearchParams();
  params.append('h', 'entry');
  params.append('content', postContent);
  if (category) {
    params.append('category', category);
  }
  params.append('published', publishedDate);
  if (photoUrl) {
    params.append('photo[]', photoUrl);
  }

  // Make POST request to Micropub endpoint
  const response = await fetch('https://micro.blog/micropub', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString()
  });

  // Check for success (201 or 202)
  if (response.status !== 201 && response.status !== 202) {
    const errorText = await response.text();
    throw new Error(`Micropub API error (${response.status}): ${errorText}`);
  }

  // Extract post URL from Location header
  const postUrl = response.headers.get('Location');
  if (!postUrl) {
    throw new Error('Micropub API did not return Location header');
  }

  return postUrl;
}

/**
 * Query all posts from Micro.blog across all categories
 * @returns {Promise<Map>} - Map of postUrl -> {content, category, published}
 */
async function queryMicroblogPosts() {
  const token = process.env.MICROBLOG_APP_TOKEN;
  if (!token) {
    throw new Error('MICROBLOG_APP_TOKEN environment variable not set');
  }

  const allPosts = new Map();
  let offset = 0;
  const limit = 100;
  let hasMore = true;

  while (hasMore) {
    const url = `https://micro.blog/micropub?q=source&limit=${limit}&offset=${offset}`;
    log(`Querying Micro.blog: offset=${offset}, limit=${limit}`, 'DEBUG');

    const response = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to query posts (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    const posts = data.items || [];

    log(`Received ${posts.length} posts from API`, 'DEBUG');

    // Build map of post URL -> post data
    for (const post of posts) {
      // FIX: post.url is inside post.properties, not at top level
      const postUrl = post.properties?.url?.[0];
      if (postUrl) {
        allPosts.set(postUrl, {
          content: post.properties?.content?.[0] || '',
          category: post.properties?.category?.[0] || '',
          categories: post.properties?.category || [],
          published: post.properties?.published?.[0] || '',
          name: post.properties?.name?.[0] || ''
        });
        log(`Mapped post: ${postUrl}`, 'DEBUG');
      } else {
        log(`Post missing URL: ${JSON.stringify(post)}`, 'DEBUG');
      }
    }

    // Check if there are more posts to fetch
    hasMore = posts.length === limit;
    offset += limit;

    log(`Fetched ${posts.length} posts from Micro.blog (offset: ${offset - limit}, total so far: ${allPosts.size})`, 'DEBUG');
  }

  log(`Total posts fetched from Micro.blog: ${allPosts.size}`, 'INFO');
  return allPosts;
}

/**
 * Normalize ISO 8601 timestamp to UTC with Z format
 * Handles both "2025-01-09T12:00:00Z" and "2025-01-09T12:00:00+00:00"
 * @param {string} dateString - ISO 8601 timestamp
 * @returns {string} - Normalized timestamp with Z format
 */
function normalizeTimestamp(dateString) {
  if (!dateString) return '';

  // Parse to Date object and back to ISO string (always uses Z format)
  const date = new Date(dateString);

  // Validate that the date is valid
  if (isNaN(date.getTime())) {
    throw new Error(`Invalid date: ${dateString}`);
  }

  return date.toISOString();
}

/**
 * Extract date from ISO format for day comparison
 * @param {string} dateString - ISO format date string
 * @returns {string} - Date in YYYY-MM-DD format
 */
function extractDateOnly(dateString) {
  try {
    const date = new Date(dateString);
    return date.toISOString().split('T')[0];
  } catch {
    return '';
  }
}

/**
 * Detect changes between spreadsheet row and existing Micro.blog post
 * Fields that affect URL slug (require delete+recreate): date, title, show, keynote
 * @param {Object} row - Spreadsheet row data
 * @param {Object} existingPost - Existing post data from Micro.blog
 * @returns {Object} - {needsUpdate: boolean, needsRegeneration: boolean, regenerationBlocked: boolean,
 *   changes: {content?, category?, published?}, regenerationReason?: string}
 *   regenerationBlocked is true when a slug-affecting field changed but the row's date is
 *   invalid: a rebuild needs a valid date, so the post must not be deleted. needsRegeneration
 *   is false in that case.
 */
function detectChanges(row, existingPost) {
  const changes = {};
  let needsRegeneration = false;
  let regenerationReason = null;

  // Normalize whitespace for comparison (reduces false positives from formatting differences)
  const normalizeWhitespace = (s) => String(s || '').trim().replace(/\s+/g, ' ');

  // Generate expected content (includes title, show, keynote)
  const expectedContent = formatPostContent(row);
  const contentNormalized = normalizeWhitespace(expectedContent);
  // Strip <img> tags before comparing — backfill scripts append images to post
  // content and they must not trigger false "title changed" URL regeneration.
  const existingContentNormalized = normalizeWhitespace(
    (existingPost.content || '').replace(/<img[^>]*>/g, '').trimEnd()
  );

  if (contentNormalized !== existingContentNormalized) {
    changes.content = expectedContent;

    // Check which slug-affecting field changed: title, show, or keynote
    const expectedKeynote = row.confirmed ? String(row.confirmed).toUpperCase().includes('KEYNOTE') : false;
    const existingHasKeynote = existingPost.content.includes('[Keynote]');

    if (expectedKeynote !== existingHasKeynote) {
      needsRegeneration = true;
      regenerationReason = 'keynote status changed (URL slug affected)';
    } else {
      // Title or show changed - both affect URL slug
      needsRegeneration = true;
      regenerationReason = 'title or show changed (URL slug affected)';
    }
  }

  // Generate expected category
  const categoryMap = {
    'Podcast': 'Podcast',
    'Video': 'Video',
    'Blog': 'Blog',
    'Presentations': 'Presentations',
    'Guest': 'Guest'
  };
  const expectedCategory = categoryMap[row.type];
  if (expectedCategory && expectedCategory !== existingPost.category) {
    changes.category = expectedCategory;
  }

  // Generate expected published date and check if date changed
  const expectedPublished = parseDateToISO(row.date);
  if (expectedPublished) {
    try {
      const expectedDateOnly = extractDateOnly(expectedPublished);
      const existingDateOnly = extractDateOnly(existingPost.published);

      if (expectedDateOnly !== existingDateOnly) {
        changes.published = expectedPublished;

        // Date changes always require regeneration (URL includes date)
        needsRegeneration = true;
        regenerationReason = 'date changed (URL slug affected)';
      }
    } catch (error) {
      // Log but don't crash if existing post has invalid date
      log(`Warning: Invalid date in post comparison - ${error.message}`, 'WARN');
    }
  }

  // A rebuild deletes the post and recreates it on the next sync, which needs a valid
  // date. With an invalid date the post would stay deleted, so block the rebuild.
  let regenerationBlocked = false;
  if (needsRegeneration && !expectedPublished) {
    needsRegeneration = false;
    regenerationBlocked = true;
  }

  return {
    needsUpdate: Object.keys(changes).length > 0,
    needsRegeneration,
    regenerationBlocked,
    regenerationReason,
    changes
  };
}

/**
 * Update a post on Micro.blog via Micropub API
 *
 * Note: This implementation uses a single-category model. When updating the category,
 * it replaces ALL existing categories with the single managed category from the spreadsheet.
 * Any additional categories added manually on Micro.blog will be overwritten.
 * This is intentional for this use case (one category per post).
 *
 * @param {string} postUrl - URL of the post to update
 * @param {Object} changes - Changes to apply {name?, content?, category?, published?}
 * @returns {Promise<void>}
 */
async function updateMicroblogPost(postUrl, changes) {
  if (DRY_RUN) {
    log(`[DRY-RUN] Would update Micro.blog post: ${postUrl}`, 'INFO');
    log(`  Changes: ${JSON.stringify(changes, null, 2)}`, 'INFO');
    return;
  }

  const token = process.env.MICROBLOG_APP_TOKEN;
  if (!token) {
    throw new Error('MICROBLOG_APP_TOKEN environment variable not set');
  }

  // Build replace object with only changed fields
  // Note: Values must be arrays per Micropub spec
  const replace = {};
  if (changes.content !== undefined) {
    replace.content = [changes.content];
  }
  if (changes.category !== undefined) {
    // Single-category model: replaces ALL categories with this one
    replace.category = [changes.category];
  }
  if (changes.published !== undefined) {
    replace.published = [changes.published];
  }

  // Make JSON POST request with update action
  const response = await fetch('https://micro.blog/micropub', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      action: 'update',
      url: postUrl,
      replace
    })
  });

  // Check for success (200 or 202)
  if (response.status !== 200 && response.status !== 202) {
    const errorText = await response.text();
    throw new Error(`Micropub update failed (${response.status}): ${errorText}`);
  }
}

const MANAGED_CATEGORIES = ['Podcast', 'Video', 'Blog', 'Presentations', 'Guest'];

/**
 * Find posts the sync should delete because no spreadsheet row points to them.
 *
 * Only posts in a managed category are candidates, so uncategorized personal posts
 * (photos, book mentions, etc.) are never touched. Titled posts are also kept: the
 * sync never sends a title when it creates a post, so a title marks a post written
 * by hand on Micro.blog, such as a blog article given the Blog category.
 *
 * @param {Map<string, {category: string, name?: string}>} existingPosts - Post URL -> post data from queryMicroblogPosts
 * @param {Set<string>} knownUrls - Post URLs recorded in the spreadsheet tabs
 * @returns {{checked: number, orphaned: Array, protectedTitled: Array}} Managed-category count, posts to delete, and titled posts kept
 */
function findOrphanedPosts(existingPosts, knownUrls) {
  const categorized = Array.from(existingPosts.entries())
    .filter(([, post]) => MANAGED_CATEGORIES.includes(post.category));
  const notInSpreadsheet = categorized.filter(([url]) => !knownUrls.has(url));
  const isTitled = ([, post]) => (post.name || '').trim() !== '';
  return {
    checked: categorized.length,
    orphaned: notInSpreadsheet.filter(entry => !isTitled(entry)),
    protectedTitled: notInSpreadsheet.filter(isTitled),
  };
}

/**
 * Delete a post from Micro.blog via Micropub API
 * @param {string} postUrl - URL of the post to delete
 * @returns {Promise<boolean>} - True if deleted successfully, false otherwise
 */
async function deleteMicroblogPost(postUrl) {
  if (DRY_RUN) {
    log(`[DRY-RUN] Would delete Micro.blog post: ${postUrl}`, 'INFO');
    return true;
  }

  const token = process.env.MICROBLOG_APP_TOKEN;
  if (!token) {
    throw new Error('MICROBLOG_APP_TOKEN environment variable not set');
  }

  // Make JSON POST request with delete action
  const response = await fetch('https://micro.blog/micropub', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      action: 'delete',
      url: postUrl
    })
  });

  // Check for success (200, 202, or 404 if already deleted)
  if (response.status === 200 || response.status === 202) {
    return true;
  } else if (response.status === 404) {
    // Post already deleted - treat as success
    log(`Post already deleted: ${postUrl}`, 'DEBUG');
    return true;
  } else {
    const errorText = await response.text();
    throw new Error(`Micropub delete failed (${response.status}): ${errorText}`);
  }
}

/**
 * Build a UTC-noon ISO timestamp, or return null when the parts are not a real
 * calendar date. JavaScript rolls impossible dates over ("2/30/2025" becomes
 * March 2), so the check compares the parts against the parsed date.
 * @param {string|number} year
 * @param {string|number} month - 1-12
 * @param {string|number} day
 * @returns {string|null}
 */
function buildCalendarDateISO(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T12:00:00Z`;
}

/**
 * Parse spreadsheet date to ISO 8601 format (UTC noon)
 * Handles formats like "1/9/2025", "01/09/2025", "January 9, 2025"
 * @param {string} dateString - Date string from spreadsheet Column D
 * @returns {string|null} - ISO 8601 timestamp (UTC noon), or null when the format is
 *   unrecognized or the date does not exist (e.g. "13/17/2025", "2/30/2025")
 */
function parseDateToISO(dateString) {
  if (!dateString || !dateString.trim()) {
    return null;
  }

  const trimmed = dateString.trim();

  // Try MM/DD/YYYY or M/D/YYYY format first (e.g., "1/9/2025", "01/09/2025")
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const [, month, day, year] = slashMatch;
    // Use UTC noon to avoid timezone shifts (Decision 12)
    const isoDate = buildCalendarDateISO(year, month, day);
    if (isoDate) return isoDate;
    log(`Invalid date format: "${dateString}"`, 'WARN');
    return null;
  }

  // Try "Month Day, Year" format (e.g., "January 9, 2025" or "Oct 26, 2025")
  const monthNames = {
    'january': '01', 'jan': '01',
    'february': '02', 'feb': '02',
    'march': '03', 'mar': '03',
    'april': '04', 'apr': '04',
    'may': '05',
    'june': '06', 'jun': '06',
    'july': '07', 'jul': '07',
    'august': '08', 'aug': '08',
    'september': '09', 'sep': '09', 'sept': '09',
    'october': '10', 'oct': '10',
    'november': '11', 'nov': '11',
    'december': '12', 'dec': '12'
  };

  const textMatch = trimmed.match(/^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  if (textMatch) {
    const [, monthName, day, year] = textMatch;
    const month = monthNames[monthName.toLowerCase()];
    if (month) {
      const isoDate = buildCalendarDateISO(year, month, day);
      if (isoDate) return isoDate;
      log(`Invalid date format: "${dateString}"`, 'WARN');
      return null;
    }
  }

  // Try ISO date YYYY-MM-DD format
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const isoDate = buildCalendarDateISO(y, m, d);
    if (isoDate) return isoDate;
    log(`Invalid date format: "${dateString}"`, 'WARN');
    return null;
  }

  // Invalid format
  log(`Invalid date format: "${dateString}"`, 'WARN');
  return null;
}

/**
 * Update the About page as a non-fatal step within the sync flow.
 * Accepts an injectable updateFn for testing.
 *
 * @param {Array} validRows - Parsed spreadsheet rows
 * @param {Object} [options]
 * @param {Function} [options.updateFn] - Replacement for updateAboutPage (for testing)
 */
async function runAboutPageUpdate(validRows, { updateFn = updateAboutPage } = {}) {
  try {
    log('\nUpdating About page...');
    const result = await updateFn(validRows, new Date());
    if (result.updated) {
      log('✅ About page updated');
    } else {
      log('ℹ️  About page content unchanged, skipping update');
    }
  } catch (error) {
    log(`⚠️  About page update failed (non-fatal): ${error.message}`, 'WARN');
  }
}

/**
 * Main sync function - reads and parses spreadsheet data
 */
async function syncContent() {
  try {
    // Show DRY_RUN mode indicator
    if (DRY_RUN) {
      console.log('\n' + '='.repeat(60));
      console.log('🔍 DRY-RUN MODE ENABLED - No actual API calls will be made');
      console.log('='.repeat(60) + '\n');
    }

    // Authenticate with Google Sheets API
    const serviceAccountJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    if (!serviceAccountJson) {
      throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON environment variable not set');
    }

    const credentials = JSON.parse(serviceAccountJson);
    const auth = new google.auth.GoogleAuth({
      credentials: credentials,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],  // Full access for Column H writes
    });

    const sheets = google.sheets({ version: 'v4', auth });

    // Read spreadsheet data — Sheet1 only
    // The "2024 & earlier" historical tab is managed by sync-historical-posts.js, not the daily sync.
    log(`Reading spreadsheet: ${SPREADSHEET_ID}`);
    const sheet1Response = await withRetry(
      () => sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: RANGE,
      }),
      'Read Sheet1'
    );
    const sheet1Rows = sheet1Response.data.values || [];
    log(`Found ${sheet1Rows.length} rows in Sheet1\n`);

    // Each item: { row: [...], tabName: 'Sheet1', tabRowIndex: N }
    const rowsWithMetadata = sheet1Rows.map((row, idx) => ({
      row,
      tabName: SHEET_NAME,
      tabRowIndex: idx + 1,  // Google Sheets is 1-indexed (row 1 = header, row 2 = first data)
    }));

    // Parse and validate rows
    const validRows = [];
    const stats = {
      total: 0,
      valid: 0,
      monthHeaders: 0,
      emptyRows: 0,
      invalidType: 0,
      missingFields: 0,
      byType: {
        'Podcast': 0,
        'Video': 0,
        'Blog': 0,
        'Presentations': 0,
        'Guest': 0
      }
    };

    for (let i = 0; i < rowsWithMetadata.length; i++) {
      const { row, tabName, tabRowIndex } = rowsWithMetadata[i];
      const isHeaderRow = (tabRowIndex === 1);  // Row 1 in each tab is the header
      const parsed = parseRow(row, i, isHeaderRow);

      // Add tab metadata to parsed object
      if (parsed) {
        parsed.tabName = tabName;
        parsed.tabRowIndex = tabRowIndex;
      }

      // Skip header row
      if (parsed === null) {
        continue;
      }

      stats.total++;

      // Validate the parsed content
      const validation = validateContent(parsed);

      if (validation.valid) {
        validRows.push(parsed);
        stats.valid++;
        stats.byType[parsed.type]++;

        // Log valid content row with format-aware output
        if (logConfig.format === 'json') {
          // Structured JSON logging
          log(`Processing ${parsed.tabName} row ${parsed.tabRowIndex}`, 'DEBUG', {
            rowIndex: parsed.rowIndex,
            title: parsed.name,
            type: parsed.type,
            date: parsed.date,
            link: parsed.link,
            valid: true
          });
        } else {
          // Pretty formatted output for local dev
          log(`Processing ${parsed.tabName} row ${parsed.tabRowIndex}`);
          console.log(`  Title: ${parsed.name}`);
          console.log(`  Type:  ${parsed.type} → /${parsed.type.toLowerCase()}`);
          console.log(`  Date:  ${parsed.date}`);
          console.log(`  Link:  ${parsed.link}`);
          console.log(`  ✓ Valid\n`);
        }
      } else {
        // Track skip reasons
        if (validation.isMonthHeader) {
          stats.monthHeaders++;
        } else if (validation.reason.includes('Empty row')) {
          stats.emptyRows++;
        } else if (validation.reason.includes('Invalid Type')) {
          stats.invalidType++;
          log(`Row ${parsed.rowIndex}: ✗ Skipped - ${validation.reason}`, 'ERROR');
        } else if (validation.reason.includes('Missing required fields')) {
          stats.missingFields++;
          log(`Row ${parsed.rowIndex}: ✗ Skipped - ${validation.reason}`, 'ERROR');
        }
      }
    }

    // ========================================================================
    // New Row Detection & Post Creation
    // ========================================================================
    // Note: Page visibility management has been moved to separate daily workflow
    // (update-page-visibility.yml) to reduce API calls from ~120/day to ~5/day

    // Filter rows that need to be posted (empty Column H)
    const rowsToPost = validRows.filter(row => !row.microblogUrl);

    // Rate limiting: Sort by date (oldest first) and limit to 1 post per run
    if (rowsToPost.length > 0) {
      // Two-tier prioritization: content with links posts before content without links
      // Within each tier, maintain chronological ordering (oldest first)
      const sortByDateAsc = (a, b) => {
        const dateA = parseDateToISO(a.date);
        const dateB = parseDateToISO(b.date);

        // Handle invalid dates (put them at the end)
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;

        // ISO 8601 strings sort correctly lexicographically
        return dateA.localeCompare(dateB);
      };

      // Partition into two tiers based on link presence (Column G)
      const withLinks = rowsToPost.filter(row => row.link);
      const withoutLinks = rowsToPost.filter(row => !row.link);

      // Sort each tier independently by date (oldest first)
      withLinks.sort(sortByDateAsc);
      withoutLinks.sort(sortByDateAsc);

      // Combine tiers: Tier 1 (with links) first, then Tier 2 (without links)
      const prioritizedRows = [...withLinks, ...withoutLinks];

      // Limit to oldest unpublished row only (rate limiting)
      const totalUnpublished = prioritizedRows.length;
      const oldestRow = prioritizedRows[0];
      rowsToPost.length = 0;
      rowsToPost.push(oldestRow);

      log(`\nRate limiting: Publishing oldest unpublished post`);
      log(`  Priority tier: ${oldestRow.link ? 'With link' : 'Without link'}`);
      log(`  Date: ${oldestRow.date}`);
      if (oldestRow.link) {
        log(`  Link: ${oldestRow.link}`);
      }
      log(`  Progress: 1 of ${totalUnpublished} unpublished posts will be published`);
      log(`  Remaining: ${totalUnpublished - 1} posts will publish over next ${totalUnpublished - 1} days`);
    } else {
      log(`\nFound ${rowsToPost.length} rows without Micro.blog URLs (need to be posted)`);
    }

    // Track post creation statistics
    const postStats = {
      attempted: 0,
      successful: 0,
      failed: 0,
      errors: []
    };

    // Create posts for rows with empty Column H
    for (const row of rowsToPost) {
      postStats.attempted++;

      try {
        // Parse date to ISO 8601
        const intendedDate = parseDateToISO(row.date);
        if (!intendedDate) {
          postStats.failed++;
          postStats.errors.push({
            row: row.rowIndex,
            title: row.name,
            error: 'Invalid date format'
          });
          log(`Row ${row.rowIndex}: Failed to parse date "${row.date}"`, 'ERROR');
          continue;
        }

        // Dual-post strategy: If intended date is in the past, create TWO posts
        // 1. Archive post with correct backdate + category
        // 2. Social post with today's date + NO category (triggers cross-posting)
        const now = new Date();
        const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0));
        const todayISO = today.toISOString();

        const intendedDateOnly = extractDateOnly(intendedDate);
        const todayDateOnly = extractDateOnly(todayISO);

        const isPastDate = intendedDateOnly < todayDateOnly;
        const postContent = formatPostContent(row);

        // Fetch and upload thumbnail if applicable (non-fatal on failure)
        let photoUrl = null;
        if (needsImage(row)) {
          if (DRY_RUN) {
            log(`[DRY-RUN] Would fetch thumbnail for ${row.link}`, 'INFO');
          } else {
            try {
              const token = process.env.MICROBLOG_APP_TOKEN;
              if (!token) throw new Error('MICROBLOG_APP_TOKEN environment variable not set');
              log(`Row ${row.rowIndex}: Fetching thumbnail for ${row.link}...`, 'INFO');
              const imageBuffer = await fetchThumbnail(row.link);
              if (imageBuffer) {
                photoUrl = await uploadImageToMediaEndpoint(imageBuffer, token);
                log(`Row ${row.rowIndex}: Thumbnail uploaded: ${photoUrl}`, 'DEBUG');
              }
            } catch (err) {
              log(`Row ${row.rowIndex}: Thumbnail fetch/upload failed (non-fatal): ${err.message}`, 'WARN');
            }
          }
        }

        if (isPastDate) {
          log(`Row ${row.rowIndex}: Past date detected (${intendedDateOnly}) - creating dual posts (archive + social)`, 'INFO');

          // POST 1: Archive post with correct backdate and category
          log(`  Creating archive post with date ${intendedDateOnly}...`, 'DEBUG');
          const archiveUrl = await withRetry(
            () => createMicroblogPost(row, postContent, intendedDate, photoUrl),
            `Create archive post for row ${row.rowIndex}`
          );
          log(`  ✅ Archive post created: ${archiveUrl}`, 'INFO');

          // POST 2: Social post with today's date and NO category
          log(`  Creating social post with date ${todayDateOnly} (no category)...`, 'DEBUG');

          // Create a modified row object without category for social post
          const socialRow = { ...row, type: '' }; // Empty type = no category
          const socialUrl = await withRetry(
            () => createMicroblogPost(socialRow, postContent, todayISO, photoUrl),
            `Create social post for row ${row.rowIndex}`
          );
          log(`  ✅ Social post created: ${socialUrl} (uncategorized, ephemeral)`, 'INFO');

          // Only track archive post URL in Column H; also marks today as a career post day
          const writeSuccess = await writeUrlToSpreadsheet(sheets, SPREADSHEET_ID, row.tabName, row.tabRowIndex, archiveUrl, true);

          if (writeSuccess) {
            postStats.successful++;
            log(`✅ Archive URL written to ${row.tabName} row ${row.tabRowIndex}`, 'DEBUG');
          } else {
            postStats.successful++;
            log(`⚠️  Posts created but failed to write archive URL to ${row.tabName} row ${row.tabRowIndex}`, 'WARN');
          }

          // Update in-memory row data with archive URL
          row.microblogUrl = archiveUrl;

        } else {
          // Today or future date - create single post normally
          log(`Row ${row.rowIndex}: Current/future date (${intendedDateOnly}) - creating single post`, 'DEBUG');

          const postUrl = await withRetry(
            () => createMicroblogPost(row, postContent, intendedDate, photoUrl),
            `Create post for row ${row.rowIndex}`
          );
          log(`✅ Post created: ${postUrl}`, 'INFO');

          // Write URL to Column H; also marks today as a career post day
          const writeSuccess = await writeUrlToSpreadsheet(sheets, SPREADSHEET_ID, row.tabName, row.tabRowIndex, postUrl, true);

          if (writeSuccess) {
            postStats.successful++;
            log(`✅ URL written to ${row.tabName} row ${row.tabRowIndex}`, 'DEBUG');
          } else {
            postStats.successful++;
            log(`⚠️  Post created but failed to write URL to ${row.tabName} row ${row.tabRowIndex}`, 'WARN');
          }

          row.microblogUrl = postUrl;
        }

        // Rate limiting: delay between writes to stay under Google Sheets quota
        await sleep(SHEETS_WRITE_DELAY_MS);

      } catch (error) {
        postStats.failed++;
        postStats.errors.push({
          row: row.rowIndex,
          title: row.name,
          error: error.message
        });
        log(`❌ Failed to create post for row ${row.rowIndex}: ${error.message}`, 'ERROR');
        // Continue with next row (partial failure handling)
      }
    }

    // ========================================================================
    // URL Regeneration for Non-Title Slugs
    // ========================================================================

    // Check existing posts for non-title URLs (timestamps/hashes) and regenerate.
    // Rows with Micro.blog's time-of-day fallback slug are skipped: a rebuild
    // returns the same slug, so it would only delete and recreate the post.
    const { toRegenerate: rowsToRegenerate, unfixable: unfixableSlugRows } =
      selectRowsToRegenerate(validRows);

    for (const row of unfixableSlugRows) {
      log(`Skipping URL regeneration for row ${row.rowIndex}: ${row.name} — slug is Micro.blog's time-of-day fallback, which a rebuild repeats (${row.microblogUrl})`, 'DEBUG');
    }

    if (rowsToRegenerate.length > 0) {
      log(`\nFound ${rowsToRegenerate.length} posts with non-title URLs (will regenerate)`, 'INFO');
    }

    // Track regeneration statistics
    const regenStats = {
      attempted: 0,
      successful: 0,
      failed: 0,
      errors: []
    };

    // Regenerate posts with non-title URLs
    for (const row of rowsToRegenerate) {
      regenStats.attempted++;

      try {
        const oldUrl = row.microblogUrl;
        const match = oldUrl.match(/\/(\d{4})\/(\d{2})\/(\d{2})\/(.+)\.html$/);
        const oldSlug = match ? match[4] : 'unknown';

        log(`Regenerating post for row ${row.rowIndex}: ${row.name}`, 'INFO');
        log(`  Old URL: ${oldUrl} (slug: ${oldSlug})`, 'DEBUG');

        // Parse the date before deleting, so a bad date never leaves the post deleted
        const publishedDate = parseDateToISO(row.date);
        if (!publishedDate) {
          regenStats.failed++;
          regenStats.errors.push({
            row: row.rowIndex,
            title: row.name,
            error: 'Invalid date format'
          });
          log(`  ❌ Failed to parse date "${row.date}"`, 'ERROR');
          continue;
        }

        // Delete the old post
        await withRetry(
          () => deleteMicroblogPost(oldUrl),
          `Delete post for regeneration (row ${row.rowIndex})`
        );
        log(`  ✓ Old post deleted`, 'DEBUG');

        const postContent = formatPostContent(row);

        // Fetch thumbnail for regenerated post (non-fatal on failure)
        let regenPhotoUrl = null;
        if (needsImage(row)) {
          try {
            const token = process.env.MICROBLOG_APP_TOKEN;
            if (token) {
              const imageBuffer = await fetchThumbnail(row.link);
              if (imageBuffer) regenPhotoUrl = await uploadImageToMediaEndpoint(imageBuffer, token);
            }
          } catch (err) {
            log(`  ⚠️  Thumbnail fetch failed during regeneration (non-fatal): ${err.message}`, 'WARN');
          }
        }

        // Create new post
        const newUrl = await withRetry(
          () => createMicroblogPost(row, postContent, publishedDate, regenPhotoUrl),
          `Recreate post for row ${row.rowIndex}`
        );

        const newMatch = newUrl.match(/\/(\d{4})\/(\d{2})\/(\d{2})\/(.+)\.html$/);
        const newSlug = newMatch ? newMatch[4] : 'unknown';

        log(`  ✓ New post created: ${newUrl} (slug: ${newSlug})`, 'INFO');

        // Write new URL to spreadsheet
        const writeSuccess = await writeUrlToSpreadsheet(sheets, SPREADSHEET_ID, row.tabName, row.tabRowIndex, newUrl);

        if (writeSuccess) {
          regenStats.successful++;
          log(`  ✅ Regenerated successfully`, 'INFO');
        } else {
          regenStats.successful++;
          log(`  ⚠️  Post regenerated but failed to write URL to spreadsheet`, 'WARN');
        }

        // Update in-memory row data
        row.microblogUrl = newUrl;

        // Rate limiting: delay between writes to stay under Google Sheets quota
        await sleep(SHEETS_WRITE_DELAY_MS);

      } catch (error) {
        regenStats.failed++;
        regenStats.errors.push({
          row: row.rowIndex,
          title: row.name,
          error: error.message
        });
        log(`❌ Failed to regenerate post for row ${row.rowIndex}: ${error.message}`, 'ERROR');
      }
    }

    // ========================================================================
    // Update Detection
    // ========================================================================

    // Query all existing posts from Micro.blog
    log(`\nQuerying existing posts from Micro.blog...`);
    const existingPosts = await withRetry(
      () => queryMicroblogPosts(),
      'Query Micro.blog posts'
    );

    // Build content-based index for finding posts after URL changes
    const postsByContent = new Map();
    for (const [url, post] of existingPosts.entries()) {
      // Use first 100 chars of content as a simple key
      const contentKey = post.content.substring(0, 100).trim();
      if (!postsByContent.has(contentKey)) {
        postsByContent.set(contentKey, []);
      }
      postsByContent.get(contentKey).push({ url, post });
    }

    // Filter rows that already have Micro.blog URLs (existing posts)
    const rowsToCheck = validRows.filter(row => row.microblogUrl);

    log(`Found ${rowsToCheck.length} rows with Micro.blog URLs (checking for updates)`);

    // Track update statistics
    const updateStats = {
      checked: 0,
      needsUpdate: 0,
      attempted: 0,
      successful: 0,
      failed: 0,
      errors: [],
      changeDetails: []
    };

    // Check each existing post for changes
    for (const row of rowsToCheck) {
      updateStats.checked++;

      let existingPost = existingPosts.get(row.microblogUrl);

      // If post not found by URL, try finding by content (handles URL changes after backdating)
      if (!existingPost) {
        const expectedContent = formatPostContent(row);
        const contentKey = expectedContent.substring(0, 100).trim();
        const candidates = postsByContent.get(contentKey) || [];

        if (candidates.length === 1) {
          // Found matching post by content - update row's URL
          const { url: newUrl, post } = candidates[0];
          log(`Row ${row.rowIndex}: Post URL changed (${row.microblogUrl} → ${newUrl})`, 'INFO');
          existingPost = post;

          // Update Column H with new URL
          const writeSuccess = await writeUrlToSpreadsheet(sheets, SPREADSHEET_ID, row.tabName, row.tabRowIndex, newUrl);
          if (writeSuccess) {
            row.microblogUrl = newUrl;  // Update in-memory data
            log(`  ✓ Column H updated with new URL`, 'DEBUG');
          }
        } else if (candidates.length > 1) {
          log(`Row ${row.rowIndex}: Multiple posts match content - cannot determine correct URL`, 'WARN');
          continue;
        } else {
          // Post truly not found (orphaned or deleted manually)
          log(`Row ${row.rowIndex}: Post not found on Micro.blog (${row.microblogUrl})`, 'WARN');
          continue;
        }
      }

      // Detect changes (content, category)
      // Note: Backdating logic removed - dual-post strategy creates both posts correctly on day 1
      const changeDetection = detectChanges(row, existingPost);

      if (changeDetection.regenerationBlocked) {
        // The title, show, or keynote changed, but the date is invalid, so the post
        // can't be rebuilt. Keep the post and its URL until the date is fixed.
        updateStats.needsUpdate++;
        updateStats.attempted++;
        updateStats.failed++;
        const error = `Invalid date "${row.date}": ${changeDetection.regenerationReason}, but the post can't be rebuilt until the date is fixed`;
        updateStats.errors.push({ row: row.rowIndex, title: row.name, error });
        log(`❌ Skipped update for row ${row.rowIndex} (${row.name}): ${error}. Keeping the post and its URL.`, 'ERROR');
        continue;
      }

      if (changeDetection.needsUpdate) {
        updateStats.needsUpdate++;
        updateStats.attempted++;

        // Log what changed
        const changedFields = Object.keys(changeDetection.changes);
        log(`Row ${row.rowIndex}: Changes detected in ${changedFields.join(', ')}`, 'INFO');

        // Track change details for summary
        updateStats.changeDetails.push({
          row: row.rowIndex,
          title: row.name,
          fields: changedFields,
          changes: changeDetection.changes
        });

        // If URL slug-affecting fields changed, delete post and clear URL for regeneration
        if (changeDetection.needsRegeneration) {
          log(`  Reason: ${changeDetection.regenerationReason}`, 'INFO');
          log(`  Deleting post for regeneration on next sync...`, 'DEBUG');

          try {
            // Delete the old post from Micro.blog
            await withRetry(
              () => deleteMicroblogPost(row.microblogUrl),
              `Delete post for regeneration (row ${row.rowIndex})`
            );
            log(`  ✓ Post deleted`, 'DEBUG');

            // Clear URL from spreadsheet (column H) so it will be recreated as new post
            const clearSuccess = await writeUrlToSpreadsheet(
              sheets,
              SPREADSHEET_ID,
              row.tabName,
              row.tabRowIndex,
              '' // Empty string clears the column
            );

            if (clearSuccess) {
              updateStats.successful++;
              log(`✅ Post marked for regeneration (URL cleared)`, 'INFO');
            } else {
              updateStats.successful++;
              log(`⚠️  Post deleted but failed to clear URL in spreadsheet`, 'WARN');
            }

            // Update in-memory row data so it's treated as new post in future syncs
            row.microblogUrl = '';

            // Rate limiting: delay between writes to stay under Google Sheets quota
            await sleep(SHEETS_WRITE_DELAY_MS);

          } catch (error) {
            updateStats.failed++;
            updateStats.errors.push({
              row: row.rowIndex,
              title: row.name,
              error: error.message
            });
            log(`❌ Failed to regenerate post for row ${row.rowIndex}: ${error.message}`, 'ERROR');
          }
        } else {
          // No URL slug change - just update the post in place
          try {
            // Apply updates to Micro.blog
            await withRetry(
              () => updateMicroblogPost(row.microblogUrl, changeDetection.changes),
              `Update post for row ${row.rowIndex}`
            );

            updateStats.successful++;
            log(`✅ Post updated: ${row.microblogUrl}`, 'INFO');

          } catch (error) {
            updateStats.failed++;
            updateStats.errors.push({
              row: row.rowIndex,
              title: row.name,
              error: error.message
            });
            log(`❌ Failed to update post for row ${row.rowIndex}: ${error.message}`, 'ERROR');
            // Continue with next row (partial failure handling)
          }
        }
      }
    }

    // ========================================================================
    // Delete Detection & Removal
    // ========================================================================

    log(`\nChecking for orphaned posts (exist in Micro.blog but not in spreadsheet)...`);
    log(`Total posts in Micro.blog: ${existingPosts.size}`, 'DEBUG');

    // Build set of all known post URLs from Sheet1 (the active sync tab)
    const spreadsheetUrls = new Set(
      validRows
        .filter(row => row.microblogUrl) // Only rows with Micro.blog URLs
        .map(row => row.microblogUrl)
    );

    // Also load URLs from the historical tab so its posts are not treated as orphans.
    // The historical tab is managed by sync-historical-posts.js, not this daily sync.
    // We read it here only to exclude those URLs from orphan deletion.
    try {
      const historicalRes = await withRetry(
        () => sheets.spreadsheets.values.get({
          spreadsheetId: SPREADSHEET_ID,
          range: `${HISTORICAL_TAB_NAME}!H:H`,
        }),
        `Read ${HISTORICAL_TAB_NAME} URLs for orphan check`
      );
      (historicalRes.data.values || []).slice(1).forEach(row => {
        const url = (row[0] || '').trim();
        if (url) spreadsheetUrls.add(url);
      });
    } catch (err) {
      log(`Error: could not read ${HISTORICAL_TAB_NAME} for orphan check — skipping orphan deletion to avoid deleting valid historical posts: ${err.message}`, 'ERROR');
      return; // Fail closed: do not run orphan deletion with an incomplete URL set
    }

    log(`Posts in spreadsheet (both tabs): ${spreadsheetUrls.size}`, 'DEBUG');

    const { checked, orphaned: orphanedPosts, protectedTitled } = findOrphanedPosts(existingPosts, spreadsheetUrls);

    log(`Posts with managed categories: ${checked}`, 'DEBUG');
    for (const [url] of protectedTitled) {
      log(`Keeping titled post not in spreadsheet (written by hand): ${url}`, 'INFO');
    }
    log(`Orphaned posts to delete: ${orphanedPosts.length}`, 'INFO');

    // Track deletion statistics
    const deleteStats = {
      checked,
      orphaned: orphanedPosts.length,
      attempted: 0,
      successful: 0,
      failed: 0,
      errors: []
    };

    // Delete orphaned posts
    for (const [postUrl, post] of orphanedPosts) {
      deleteStats.attempted++;

      try {
        log(`Deleting orphaned post: ${postUrl}`, 'INFO');
        log(`  Category: ${post.category}`, 'DEBUG');
        log(`  Content preview: ${post.content.substring(0, 50)}...`, 'DEBUG');

        // Delete post with retry logic
        await withRetry(
          () => deleteMicroblogPost(postUrl),
          `Delete post ${postUrl}`
        );

        deleteStats.successful++;
        log(`✅ Deleted: ${postUrl}`, 'INFO');

      } catch (error) {
        deleteStats.failed++;
        deleteStats.errors.push({
          url: postUrl,
          category: post.category,
          error: error.message
        });
        log(`❌ Failed to delete post ${postUrl}: ${error.message}`, 'ERROR');
        // Continue with next post (partial failure handling)
      }
    }

    // ========================================================================
    // Summary Statistics
    // ========================================================================

    // Print summary with format-aware output
    if (logConfig.format === 'json') {
      // Structured JSON summary
      log('Processing complete', 'INFO', {
        summary: {
          parsing: {
            totalRows: stats.total,
            validRows: stats.valid,
            skippedRows: stats.total - stats.valid,
            byType: stats.byType,
            skippedBreakdown: {
              monthHeaders: stats.monthHeaders,
              emptyRows: stats.emptyRows,
              invalidType: stats.invalidType,
              missingFields: stats.missingFields
            }
          },
          posting: {
            rowsToPost: rowsToPost.length,
            attempted: postStats.attempted,
            successful: postStats.successful,
            failed: postStats.failed,
            errors: postStats.errors
          },
          updating: {
            checked: updateStats.checked,
            needsUpdate: updateStats.needsUpdate,
            attempted: updateStats.attempted,
            successful: updateStats.successful,
            failed: updateStats.failed,
            errors: updateStats.errors,
            changeDetails: updateStats.changeDetails
          },
          deleting: {
            checked: deleteStats.checked,
            orphaned: deleteStats.orphaned,
            attempted: deleteStats.attempted,
            successful: deleteStats.successful,
            failed: deleteStats.failed,
            errors: deleteStats.errors
          }
        }
      });
    } else {
      // Pretty formatted summary for local dev (only at INFO level and above)
      if (logConfig.minLevel <= LogLevel.INFO) {
        console.log('\n' + '='.repeat(60));
        log('SUMMARY STATISTICS');
        console.log('='.repeat(60));
        console.log('\n📊 Processing Overview:');
        console.log(`  Total rows processed:     ${stats.total}`);
        console.log(`  ✓ Valid content rows:     ${stats.valid}`);
        console.log(`  ✗ Skipped rows:           ${stats.total - stats.valid}`);

        console.log('\n📝 Valid Content by Type:');
        Object.entries(stats.byType).forEach(([type, count]) => {
          const url = `/${type.toLowerCase()}`;
          console.log(`  ${type.padEnd(15)} ${String(count).padStart(2)} → ${url}`);
        });

        console.log('\n🚫 Skipped Rows Breakdown:');
        console.log(`  Month headers:            ${stats.monthHeaders}`);
        console.log(`  Empty rows:               ${stats.emptyRows}`);
        console.log(`  Invalid type:             ${stats.invalidType}`);
        console.log(`  Missing required fields:  ${stats.missingFields}`);

        // Post creation summary
        if (rowsToPost.length > 0) {
          console.log('\n📤 Post Creation Results:');
          console.log(`  Rows needing posts:       ${rowsToPost.length}`);
          console.log(`  Posts attempted:          ${postStats.attempted}`);
          console.log(`  ✅ Successfully created:  ${postStats.successful}`);
          console.log(`  ❌ Failed:                ${postStats.failed}`);

          if (postStats.errors.length > 0) {
            console.log('\n  Errors:');
            postStats.errors.forEach(err => {
              console.log(`    Row ${err.row} (${err.title}): ${err.error}`);
            });
          }
        }

        // Post regeneration summary
        if (regenStats.attempted > 0) {
          console.log('\n🔄 URL Regeneration Results:');
          console.log(`  Non-title URLs found:     ${rowsToRegenerate.length}`);
          console.log(`  Regenerations attempted:  ${regenStats.attempted}`);
          console.log(`  ✅ Successfully regenerated: ${regenStats.successful}`);
          console.log(`  ❌ Failed:                ${regenStats.failed}`);

          if (regenStats.errors.length > 0) {
            console.log('\n  Errors:');
            regenStats.errors.forEach(err => {
              console.log(`    Row ${err.row} (${err.title}): ${err.error}`);
            });
          }
        }

        // Post update summary
        if (updateStats.checked > 0) {
          console.log('\n📝 Post Update Results:');
          console.log(`  Posts checked:            ${updateStats.checked}`);
          console.log(`  Updates needed:           ${updateStats.needsUpdate}`);
          console.log(`  Updates attempted:        ${updateStats.attempted}`);
          console.log(`  ✅ Successfully updated:  ${updateStats.successful}`);
          console.log(`  ❌ Failed:                ${updateStats.failed}`);

          if (updateStats.changeDetails.length > 0) {
            console.log('\n  Changes detected:');
            updateStats.changeDetails.forEach(detail => {
              console.log(`    Row ${detail.row} (${detail.title}): ${detail.fields.join(', ')}`);
            });
          }

          if (updateStats.errors.length > 0) {
            console.log('\n  Errors:');
            updateStats.errors.forEach(err => {
              console.log(`    Row ${err.row} (${err.title}): ${err.error}`);
            });
          }
        }

        // Post deletion summary
        if (deleteStats.checked > 0) {
          console.log('\n🗑️  Post Deletion Results:');
          console.log(`  Categorized posts checked:${deleteStats.checked}`);
          console.log(`  Orphaned posts found:     ${deleteStats.orphaned}`);
          console.log(`  Deletions attempted:      ${deleteStats.attempted}`);
          console.log(`  ✅ Successfully deleted:  ${deleteStats.successful}`);
          console.log(`  ❌ Failed:                ${deleteStats.failed}`);

          if (deleteStats.errors.length > 0) {
            console.log('\n  Errors:');
            deleteStats.errors.forEach(err => {
              console.log(`    ${err.url} (${err.category}): ${err.error}`);
            });
          }
        }

        console.log('\n' + '='.repeat(60));
        const totalChanges = postStats.successful + regenStats.successful + updateStats.successful + deleteStats.successful;
        if (totalChanges > 0) {
          const changes = [];
          if (postStats.successful > 0) changes.push(`${postStats.successful} created`);
          if (regenStats.successful > 0) changes.push(`${regenStats.successful} regenerated`);
          if (updateStats.successful > 0) changes.push(`${updateStats.successful} updated`);
          if (deleteStats.successful > 0) changes.push(`${deleteStats.successful} deleted`);
          log(`✅ Sync complete: ${changes.join(', ')}`);
        } else if (rowsToPost.length === 0 && regenStats.attempted === 0 && updateStats.needsUpdate === 0 && deleteStats.orphaned === 0) {
          log(`✅ Sync complete: All content up to date (no changes needed)`);
        } else {
          log(`⚠️  Sync complete with errors: ${postStats.successful}/${postStats.attempted} posts created, ${regenStats.successful}/${regenStats.attempted} regenerated, ${updateStats.successful}/${updateStats.attempted} posts updated, ${deleteStats.successful}/${deleteStats.attempted} posts deleted`);
        }
        console.log('='.repeat(60) + '\n');
      }
    }

    if (DRY_RUN) {
      log('[DRY-RUN] Skipping About page update');
    } else {
      await runAboutPageUpdate(validRows);
    }

  } catch (error) {
    // Classify the error
    const errorInfo = classifyError(error);

    // Log error with classification
    log(`❌ Error syncing content [${errorInfo.type}]: ${errorInfo.message}`, 'ERROR', {
      errorType: errorInfo.type,
      originalError: error.message,
      shouldRetry: errorInfo.shouldRetry
    });

    // Include stack trace in DEBUG mode
    if (logConfig.minLevel === LogLevel.DEBUG && error.stack) {
      log('Stack trace:', 'DEBUG', { stack: error.stack });
    }

    // Exit with error code
    process.exit(1);
  }
}

// Run the sync if invoked directly (not imported as module)
if (require.main === module) {
  syncContent();
}

// Export for testing and programmatic use
module.exports = {
  syncContent,
  runAboutPageUpdate,
  // Exported for unit testing
  parseRow,
  queryMicroblogPosts,
  findOrphanedPosts,
  detectChanges,
  parseDateToISO,
  normalizeTimestamp,
  isTimeOfDayFallbackSlug,
  selectRowsToRegenerate,
  formatPostContent,
  needsImage,
  uploadImageToMediaEndpoint,
  createMicroblogPost,
  writeUrlToSpreadsheet,
};
