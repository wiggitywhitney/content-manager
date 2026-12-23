// ABOUTME: Fetches thumbnail images for YouTube videos, SDI podcast episodes, web pages, and direct image URLs.
// ABOUTME: YouTube: tries maxresdefault.jpg first, falls back to hqdefault.jpg. SDI: parses RSS feed. Web pages: converts the og:image to JPEG. Direct URLs: converts to JPEG.

'use strict';

/**
 * Extract YouTube video ID from a URL.
 * Handles: youtu.be/{ID}, youtube.com/watch?v={ID}, youtube.com/live/{ID}.
 *
 * @param {string} youtubeUrl
 * @returns {string} Video ID
 */
function extractVideoId(youtubeUrl) {
  let url;
  try {
    url = new URL(youtubeUrl);
  } catch {
    throw new Error(`Invalid YouTube URL: ${youtubeUrl}`);
  }

  if (url.hostname === 'youtu.be' || url.hostname === 'www.youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    if (!id) throw new Error(`No video ID in YouTube URL: ${youtubeUrl}`);
    return id;
  }

  if (url.hostname === 'www.youtube.com' || url.hostname === 'youtube.com') {
    // Standard watch URL: ?v=ID
    const id = url.searchParams.get('v');
    if (id) return id;

    // Live URL: /live/ID
    const pathParts = url.pathname.split('/').filter(Boolean);
    if (pathParts[0] === 'live' && pathParts[1]) return pathParts[1];

    throw new Error(`No video ID in YouTube URL: ${youtubeUrl}`);
  }

  throw new Error(`Unrecognized YouTube URL format: ${youtubeUrl}`);
}

/**
 * Fetch a thumbnail image as a Buffer.
 * For YouTube URLs: tries maxresdefault.jpg first, falls back to hqdefault.jpg on 404,
 * throws on other failures.
 * For SDI episode URLs: parses the SDI RSS feed to find the episode artwork,
 * returns null (with console.warn) on RSS fetch failure or missing episode.
 * For any other URL: fetches the URL directly, throws on non-200. If the response is an
 * HTML page, fetches the page's og:image instead, and throws if the page doesn't have one.
 *
 * @param {string} url - YouTube video URL, SDI episode URL, web page URL, or direct image URL
 * @returns {Promise<Buffer|null>} Image bytes as a Buffer, or null if SDI lookup fails
 */
async function fetchThumbnail(url) {
  if (isSdiUrl(url)) {
    return fetchSdiThumbnail(url);
  }

  if (isYoutubeUrl(url)) {
    const videoId = extractVideoId(url);
    const maxresUrl = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    const hqUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const maxresRes = await fetch(maxresUrl);
    if (maxresRes.ok) {
      return Buffer.from(await maxresRes.arrayBuffer());
    }

    if (maxresRes.status !== 404) {
      throw new Error(`Failed to fetch thumbnail (${maxresRes.status}): ${maxresUrl}`);
    }

    const hqRes = await fetch(hqUrl);
    if (!hqRes.ok) {
      throw new Error(`Failed to fetch thumbnail (${hqRes.status}): ${hqUrl}`);
    }

    return Buffer.from(await hqRes.arrayBuffer());
  }

  try {
    new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }

  let res = await fetchImage(url);
  if (isHtmlResponse(res)) {
    const ogImage = extractOgImage(await res.text());
    if (!ogImage) {
      throw new Error(`No og:image found on page: ${url}`);
    }
    // res.url is the final URL after redirects, which relative image URLs resolve against
    res = await fetchImage(new URL(ogImage, res.url).href);
  }
  const rawBuffer = Buffer.from(await res.arrayBuffer());
  return convertToJpeg(rawBuffer);
}

/**
 * Fetch a URL, throwing an error that names the URL and status on non-200.
 *
 * @param {string} url
 * @returns {Promise<Response>}
 */
async function fetchImage(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch image (${res.status}): ${url}`);
  }
  return res;
}

/**
 * Returns true if the response's content type is HTML.
 *
 * @param {Response} res
 * @returns {boolean}
 */
function isHtmlResponse(res) {
  return /^text\/html\b/i.test(res.headers.get('content-type') ?? '');
}

// Matches a comment, a whole script element, or an opening tag. Matching all three in one pass
// keeps tags inside comments and scripts, and markup inside quoted attributes, from being read as tags.
const HTML_TOKEN =
  /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<[a-z](?:[^>=]|=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["']))*>/gi;

/**
 * Find the first non-empty og:image URL in a page's meta tags, ignoring comments and scripts.
 *
 * @param {string} html
 * @returns {string|null} The URL as written on the page (possibly relative), with HTML entities decoded
 */
function extractOgImage(html) {
  for (const [tag] of html.matchAll(HTML_TOKEN)) {
    if (!/^<meta\s/i.test(tag)) continue;
    const attributes = {};
    for (const [, name, doubleQuoted, singleQuoted, unquoted] of tag.matchAll(
      /([^\s=>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g
    )) {
      attributes[name.toLowerCase()] = doubleQuoted ?? singleQuoted ?? unquoted;
    }
    const content = attributes.content?.trim();
    if (attributes.property?.toLowerCase() === 'og:image' && content) {
      return decodeHtmlEntities(content);
    }
  }
  return null;
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * Decode the HTML entities that can appear in a URL attribute: numeric entities and the
 * five basic named ones. Decodes in a single pass so escaped entities aren't decoded twice.
 *
 * @param {string} text
 * @returns {string}
 */
function decodeHtmlEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_match, hex, decimal, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()];
    return String.fromCodePoint(hex ? parseInt(hex, 16) : parseInt(decimal, 10));
  });
}

/**
 * Resize and convert an image buffer to JPEG.
 * Caps the long side at 1920px; never upscales.
 * Used to keep direct-URL images (e.g. board PNGs) within platform upload limits.
 *
 * @param {Buffer} buffer - Raw image bytes in any format sharp supports
 * @returns {Promise<Buffer>} JPEG image bytes
 */
async function convertToJpeg(buffer) {
  const sharp = require('sharp');
  return sharp(buffer)
    .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
}

const SDI_FEED_URL = 'https://feeds.fireside.fm/softwaredefinedinterviews/rss';

/**
 * Returns true if the URL is a YouTube video URL.
 *
 * @param {string} url
 * @returns {boolean}
 */
function isYoutubeUrl(url) {
  try {
    const h = new URL(url).hostname;
    return h === 'youtu.be' || h === 'www.youtu.be' || h === 'youtube.com' || h === 'www.youtube.com';
  } catch {
    return false;
  }
}

/**
 * Returns true if the URL is a Software Defined Interviews episode URL.
 *
 * @param {string} url
 * @returns {boolean}
 */
function isSdiUrl(url) {
  try {
    const h = new URL(url).hostname;
    return h === 'softwaredefinedinterviews.com' || h.endsWith('.softwaredefinedinterviews.com');
  } catch {
    return false;
  }
}

/**
 * Fetch thumbnail for an SDI episode by parsing the RSS feed.
 * Returns null (with a console.warn) if the feed can't be fetched or the episode isn't found.
 *
 * @param {string} episodeUrl - Full SDI episode URL
 * @returns {Promise<Buffer|null>}
 */
async function fetchSdiThumbnail(episodeUrl) {
  try {
    const feedRes = await fetch(SDI_FEED_URL);
    if (!feedRes.ok) {
      console.warn(`[fetch-thumbnail] SDI RSS feed fetch failed (${feedRes.status}) — skipping thumbnail`); // eslint-disable-line no-console
      return null;
    }

    const rssText = await feedRes.text();

    // Normalize the episode URL for comparison (strip trailing slash)
    const normalizedTarget = episodeUrl.replace(/\/$/, '');

    // Split RSS into items and find the matching one
    const items = rssText.split('<item>').slice(1);
    let imageUrl = null;
    for (const item of items) {
      const linkMatch = item.match(/<link>([^<]+)<\/link>/);
      if (!linkMatch) continue;
      const itemUrl = linkMatch[1].trim().replace(/\/$/, '');
      if (itemUrl === normalizedTarget) {
        const imgMatch = item.match(/<itunes:image\s[^>]*href="([^"]+)"/);
        if (imgMatch) imageUrl = imgMatch[1];
        break;
      }
    }

    if (!imageUrl) {
      console.warn(`[fetch-thumbnail] SDI episode not found in RSS feed: ${episodeUrl}`); // eslint-disable-line no-console
      return null;
    }

    const imgRes = await fetch(imageUrl);
    if (!imgRes.ok) {
      console.warn(`[fetch-thumbnail] SDI episode image fetch failed (${imgRes.status}): ${imageUrl}`); // eslint-disable-line no-console
      return null;
    }

    return Buffer.from(await imgRes.arrayBuffer());
  } catch (err) {
    console.warn(`[fetch-thumbnail] SDI thumbnail lookup failed: ${err.message} — skipping thumbnail`); // eslint-disable-line no-console
    return null;
  }
}

module.exports = { fetchThumbnail, extractVideoId, isYoutubeUrl, isSdiUrl, fetchSdiThumbnail };
