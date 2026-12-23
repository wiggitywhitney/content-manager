// ABOUTME: Unit tests for fetch-thumbnail.js — fetchThumbnail and extractVideoId.

'use strict';

jest.mock('sharp', () => {
  const chainable = {
    resize: jest.fn().mockReturnThis(),
    jpeg: jest.fn().mockReturnThis(),
    toBuffer: jest.fn().mockResolvedValue(Buffer.from('converted-jpeg-data')),
  };
  return jest.fn().mockReturnValue(chainable);
});

const { fetchThumbnail, extractVideoId } = require('../src/fetch-thumbnail');

const FAKE_IMAGE_BYTES = Buffer.from('fake-jpeg-data');

describe('extractVideoId', () => {
  test('extracts ID from youtu.be short URL', () => {
    expect(extractVideoId('https://youtu.be/abc123')).toBe('abc123');
  });

  test('extracts ID from youtube.com watch URL', () => {
    expect(extractVideoId('https://www.youtube.com/watch?v=XYZ789')).toBe('XYZ789');
  });

  test('extracts ID from youtube.com without www', () => {
    expect(extractVideoId('https://youtube.com/watch?v=DEFGH')).toBe('DEFGH');
  });

  test('throws on malformed URL', () => {
    expect(() => extractVideoId('not-a-url')).toThrow('Invalid YouTube URL');
  });

  test('throws when youtu.be has no path segment', () => {
    expect(() => extractVideoId('https://youtu.be/')).toThrow('No video ID in YouTube URL');
  });

  test('handles youtu.be URL with trailing slash', () => {
    expect(extractVideoId('https://youtu.be/abc123/')).toBe('abc123');
  });

  test('ignores extra path segments in youtu.be URL', () => {
    expect(extractVideoId('https://youtu.be/abc123/extra')).toBe('abc123');
  });

  test('extracts ID from youtube.com/live URL', () => {
    expect(extractVideoId('https://www.youtube.com/live/Q4SE6yiujpk')).toBe('Q4SE6yiujpk');
  });

  test('extracts ID from youtube.com/live URL with timestamp param', () => {
    expect(extractVideoId('https://www.youtube.com/live/iwKzn3hMoi0?t=481s')).toBe('iwKzn3hMoi0');
  });

  test('throws when youtube.com has no v param and is not a live URL', () => {
    expect(() => extractVideoId('https://www.youtube.com/watch')).toThrow('No video ID in YouTube URL');
  });

  test('throws for unrecognized YouTube domain', () => {
    expect(() => extractVideoId('https://vimeo.com/12345')).toThrow('Unrecognized YouTube URL format');
  });

  test('extracts ID from www.youtu.be short URL', () => {
    expect(extractVideoId('https://www.youtu.be/abc123')).toBe('abc123');
  });
});

describe('fetchThumbnail', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    delete global.fetch;
  });

  test('returns buffer from maxresdefault on success', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      arrayBuffer: () => Promise.resolve(FAKE_IMAGE_BYTES.buffer),
    });

    const result = await fetchThumbnail('https://youtu.be/abc123');
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('https://i.ytimg.com/vi/abc123/maxresdefault.jpg');
  });

  test('falls back to hqdefault when maxresdefault returns 404', async () => {
    global.fetch
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: () => Promise.resolve(FAKE_IMAGE_BYTES.buffer),
      });

    const result = await fetchThumbnail('https://youtu.be/abc123');
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenNthCalledWith(1, 'https://i.ytimg.com/vi/abc123/maxresdefault.jpg');
    expect(global.fetch).toHaveBeenNthCalledWith(2, 'https://i.ytimg.com/vi/abc123/hqdefault.jpg');
  });

  test('throws when maxresdefault fails with non-404 status', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(fetchThumbnail('https://youtu.be/abc123')).rejects.toThrow('Failed to fetch thumbnail (500)');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('throws when both maxresdefault and hqdefault fail', async () => {
    global.fetch
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: false, status: 404 });

    await expect(fetchThumbnail('https://youtu.be/abc123')).rejects.toThrow('Failed to fetch thumbnail (404)');
  });

  test('throws on malformed URL', async () => {
    await expect(fetchThumbnail('not-a-url')).rejects.toThrow('Invalid URL');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('fetchThumbnail — direct image URLs', () => {
  let sharpMock;

  beforeEach(() => {
    global.fetch = jest.fn();
    sharpMock = require('sharp');
    jest.clearAllMocks();
    // Re-apply return values cleared by clearAllMocks
    const chainable = {
      resize: jest.fn().mockReturnThis(),
      jpeg: jest.fn().mockReturnThis(),
      toBuffer: jest.fn().mockResolvedValue(Buffer.from('converted-jpeg-data')),
    };
    sharpMock.mockReturnValue(chainable);
  });

  afterEach(() => {
    delete global.fetch;
  });

  test('returns buffer from a direct image URL', async () => {
    const FAKE_IMAGE_BYTES = Buffer.from('fake-jpeg-data');
    global.fetch.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'image/jpeg' }),
      arrayBuffer: () => Promise.resolve(FAKE_IMAGE_BYTES.buffer),
    });

    const result = await fetchThumbnail('https://i.ytimg.com/vi/RNaa_48LWBY/maxresdefault.jpg');
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('https://i.ytimg.com/vi/RNaa_48LWBY/maxresdefault.jpg');
  });

  test('passes raw buffer through sharp for JPEG conversion on direct image URLs', async () => {
    const RAW_PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47]); // PNG magic bytes
    global.fetch.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'image/png' }),
      arrayBuffer: () => Promise.resolve(RAW_PNG_BYTES.buffer),
    });

    const result = await fetchThumbnail('https://raw.githubusercontent.com/wiggitywhitney/board-notes/main/thunder/ep19/board.png');

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result).toEqual(Buffer.from('converted-jpeg-data'));
    expect(sharpMock).toHaveBeenCalledWith(expect.any(Buffer));
    const chainable = sharpMock.mock.results[0].value;
    expect(chainable.resize).toHaveBeenCalledWith(1920, 1920, { fit: 'inside', withoutEnlargement: true });
    expect(chainable.jpeg).toHaveBeenCalledWith({ quality: 90 });
    expect(chainable.toBuffer).toHaveBeenCalled();
  });

  test('throws when direct image URL returns non-200', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 403 });

    await expect(
      fetchThumbnail('https://raw.githubusercontent.com/wiggitywhitney/board-notes/main/thunder/ep19/board.png')
    ).rejects.toThrow('Failed to fetch image (403)');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('fetchThumbnail — web pages', () => {
  const PAGE_URL = 'https://www.example.com/episodes/377/';
  const IMAGE_URL = 'https://www.example.com/img/377-social.jpg';
  const PAGE_IMAGE_BYTES = Buffer.from('page-image-data');
  const CONVERTED_BYTES = Buffer.from('converted-jpeg-data');
  let sharpMock;

  const htmlResponse = (headTags, { contentType = 'text/html; charset=UTF-8', url = PAGE_URL } = {}) => ({
    ok: true,
    url,
    headers: new Headers({ 'content-type': contentType }),
    text: () => Promise.resolve(`<!DOCTYPE html><html><head>${headTags}</head><body></body></html>`),
  });

  const imageResponse = () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    arrayBuffer: () => Promise.resolve(PAGE_IMAGE_BYTES),
  });

  beforeEach(() => {
    global.fetch = jest.fn();
    sharpMock = require('sharp');
    sharpMock.mockReset();
    sharpMock.mockReturnValue({
      resize: jest.fn().mockReturnThis(),
      jpeg: jest.fn().mockReturnThis(),
      toBuffer: jest.fn().mockResolvedValue(CONVERTED_BYTES),
    });
  });

  afterEach(() => {
    delete global.fetch;
  });

  test.each([
    ['property before content', `<meta property="og:image" content="${IMAGE_URL}">`, IMAGE_URL],
    ['content before property', `<meta content="${IMAGE_URL}" property="og:image" />`, IMAGE_URL],
    ['single-quoted attributes', `<meta property='og:image' content='${IMAGE_URL}'>`, IMAGE_URL],
    ['unquoted attributes', `<meta property=og:image content=${IMAGE_URL}>`, IMAGE_URL],
    ['uppercase tag and attributes', `<META PROPERTY="og:image" CONTENT="${IMAGE_URL}">`, IMAGE_URL],
    ['attributes split across lines', `<meta\n  property="og:image"\n  content="${IMAGE_URL}"\n>`, IMAGE_URL],
    [
      'og:image:width and twitter:image listed first',
      `<meta property="og:image:width" content="1200"><meta name="twitter:image" content="/twitter.jpg"><meta property="og:image" content="${IMAGE_URL}">`,
      IMAGE_URL,
    ],
    [
      'several og:image tags (uses the first)',
      `<meta property="og:image" content="${IMAGE_URL}"><meta property="og:image" content="/second.jpg">`,
      IMAGE_URL,
    ],
    [
      'a commented-out og:image listed first',
      `<!-- <meta property="og:image" content="/old.jpg">\n--><meta property="og:image" content="${IMAGE_URL}">`,
      IMAGE_URL,
    ],
    [
      'og:image markup inside a script listed first',
      `<script>const tag = '<meta property="og:image" content="/old.jpg">';</script><meta property="og:image" content="${IMAGE_URL}">`,
      IMAGE_URL,
    ],
    [
      'a quoted <script> in an earlier meta tag',
      `<meta name="description" content="Using <script> safely"><meta property="og:image" content="${IMAGE_URL}"><script>run()</script>`,
      IMAGE_URL,
    ],
    [
      'a quoted <!-- in an earlier link tag',
      `<link title="What <!-- means" href="/a"><meta property="og:image" content="${IMAGE_URL}"><!-- end -->`,
      IMAGE_URL,
    ],
    [
      'comment-like text in the image URL',
      '<meta property="og:image" content="/a.jpg?t=<!--x-->y">',
      'https://www.example.com/a.jpg?t=%3C!--x--%3Ey',
    ],
    [
      'a stray apostrophe in an earlier tag',
      `<link title=it's href=/a><meta property="og:image" content="${IMAGE_URL}">`,
      IMAGE_URL,
    ],
    ['root-relative image URL', '<meta property="og:image" content="/img/377-social.jpg">', IMAGE_URL],
    ['path-relative image URL', '<meta property="og:image" content="cover.jpg">', `${PAGE_URL}cover.jpg`],
    ['protocol-relative image URL', '<meta property="og:image" content="//cdn.example.com/a.jpg">', 'https://cdn.example.com/a.jpg'],
    ['named entity', '<meta property="og:image" content="/i?w=1200&amp;h=628">', 'https://www.example.com/i?w=1200&h=628'],
    ['decimal and hex entities', '<meta property="og:image" content="/i?w=1200&#38;h=628&#x26;q=9">', 'https://www.example.com/i?w=1200&h=628&q=9'],
    ['double-escaped entity (decoded once)', '<meta property="og:image" content="/i?a=1&amp;#38;b">', 'https://www.example.com/i?a=1&#38;b'],
  ])('fetches og:image and converts it to JPEG: %s', async (_name, headTags, expectedImageUrl) => {
    global.fetch.mockResolvedValueOnce(htmlResponse(headTags)).mockResolvedValueOnce(imageResponse());

    const result = await fetchThumbnail(PAGE_URL);

    expect(global.fetch.mock.calls).toEqual([[PAGE_URL], [expectedImageUrl]]);
    expect(sharpMock).toHaveBeenCalledTimes(1);
    expect(sharpMock).toHaveBeenCalledWith(PAGE_IMAGE_BYTES);
    expect(result).toEqual(CONVERTED_BYTES);
  });

  test('recognizes an HTML content type regardless of case', async () => {
    global.fetch
      .mockResolvedValueOnce(htmlResponse(`<meta property="og:image" content="${IMAGE_URL}">`, { contentType: 'Text/HTML' }))
      .mockResolvedValueOnce(imageResponse());

    expect(await fetchThumbnail(PAGE_URL)).toEqual(CONVERTED_BYTES);
  });

  test('resolves a relative image URL against the final URL after a redirect', async () => {
    global.fetch
      .mockResolvedValueOnce(
        htmlResponse('<meta property="og:image" content="/img/a.jpg">', { url: 'https://new.example.org/post/' })
      )
      .mockResolvedValueOnce(imageResponse());

    await fetchThumbnail(PAGE_URL);

    expect(global.fetch).toHaveBeenNthCalledWith(2, 'https://new.example.org/img/a.jpg');
  });

  test.each([
    ['no og:image tag', '<meta property="og:title" content="Episode 377">'],
    ['only a commented-out og:image', '<!-- <meta property="og:image" content="/old.jpg"> -->'],
    ['an empty og:image', '<meta property="og:image" content="">'],
    ['an og:image tag with no content', '<meta property="og:image">'],
  ])('throws an error naming the page URL when the page has %s', async (_name, headTags) => {
    global.fetch.mockResolvedValueOnce(htmlResponse(headTags));

    await expect(fetchThumbnail(PAGE_URL)).rejects.toThrow(`No og:image found on page: ${PAGE_URL}`);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(sharpMock).not.toHaveBeenCalled();
  });

  test('throws an error naming the image URL and status when the og:image fetch fails', async () => {
    global.fetch
      .mockResolvedValueOnce(htmlResponse(`<meta property="og:image" content="${IMAGE_URL}">`))
      .mockResolvedValueOnce({ ok: false, status: 404 });

    await expect(fetchThumbnail(PAGE_URL)).rejects.toThrow(`Failed to fetch image (404): ${IMAGE_URL}`);
    expect(sharpMock).not.toHaveBeenCalled();
  });
});

const FAKE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <item>
      <title>Episode 123: Some Title</title>
      <link>https://www.softwaredefinedinterviews.com/123</link>
      <itunes:image href="https://cdn.fireside.fm/artwork/episode123.jpg"/>
    </item>
    <item>
      <title>Episode 99: Another Episode</title>
      <link>https://www.softwaredefinedinterviews.com/99</link>
      <itunes:image href="https://cdn.fireside.fm/artwork/episode99.jpg"/>
    </item>
  </channel>
</rss>`;

describe('fetchThumbnail — SDI episodes', () => {
  let consoleSpy;

  beforeEach(() => {
    global.fetch = jest.fn();
    consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    delete global.fetch;
    consoleSpy.mockRestore();
  });

  test('fetches RSS feed and returns image buffer for matching SDI episode', async () => {
    global.fetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(FAKE_RSS) })         // RSS feed
      .mockResolvedValueOnce({ ok: true, arrayBuffer: () => Promise.resolve(FAKE_IMAGE_BYTES.buffer) }); // image

    const result = await fetchThumbnail('https://www.softwaredefinedinterviews.com/123');

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(global.fetch).toHaveBeenNthCalledWith(1, 'https://feeds.fireside.fm/softwaredefinedinterviews/rss');
    expect(global.fetch).toHaveBeenNthCalledWith(2, 'https://cdn.fireside.fm/artwork/episode123.jpg');
  });

  test('matches episode by URL with or without trailing slash', async () => {
    global.fetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(FAKE_RSS) })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: () => Promise.resolve(FAKE_IMAGE_BYTES.buffer) });

    const result = await fetchThumbnail('https://www.softwaredefinedinterviews.com/123/');

    expect(Buffer.isBuffer(result)).toBe(true);
  });

  test('returns null and logs warning when episode is not found in RSS feed', async () => {
    global.fetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(FAKE_RSS) });

    const result = await fetchThumbnail('https://www.softwaredefinedinterviews.com/999');

    expect(result).toBeNull();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('not found'));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('returns null and logs warning when RSS feed fetch fails with non-ok status', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 503 });

    const result = await fetchThumbnail('https://www.softwaredefinedinterviews.com/123');

    expect(result).toBeNull();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('503'));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('returns null and logs warning when fetch() rejects (network error)', async () => {
    global.fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const result = await fetchThumbnail('https://www.softwaredefinedinterviews.com/123');

    expect(result).toBeNull();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });
});

describe('fetchThumbnail — www.youtu.be URLs', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    delete global.fetch;
  });

  test('fetches YouTube thumbnail from www.youtu.be URL', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      arrayBuffer: () => Promise.resolve(FAKE_IMAGE_BYTES.buffer),
    });

    const result = await fetchThumbnail('https://www.youtu.be/uIuBBp3Ib64');
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith('https://i.ytimg.com/vi/uIuBBp3Ib64/maxresdefault.jpg');
  });
});
