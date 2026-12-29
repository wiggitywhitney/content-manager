// ABOUTME: Unit tests for sync-content.js — covers parseRow highlight column parsing, needsImage logic, detectChanges, runAboutPageUpdate integration,
// ABOUTME: and orphan detection (which posts the sync may delete).
'use strict';

const { parseRow, runAboutPageUpdate, needsImage, detectChanges, findOrphanedPosts, queryMicroblogPosts,
  parseDateToISO, isTimeOfDayFallbackSlug, selectRowsToRegenerate } = require('../src/sync-content');

// Minimal valid row fixture (columns A-I, no highlight columns)
function makeRow({ name = 'Test Talk', type = 'Podcast', show = 'SDI', date = '1/1/2026',
  location = '', confirmed = '', link = 'https://example.com', microblogUrl = '', postedAt = '',
  highlight = '', highlightPriority = '' } = {}) {
  return [name, type, show, date, location, confirmed, link, microblogUrl, postedAt, highlight, highlightPriority];
}

describe('parseRow', () => {
  describe('highlight field (Column J)', () => {
    test('returns highlight: false when column J is empty', () => {
      const result = parseRow(makeRow({ highlight: '' }), 1);
      expect(result.highlight).toBe(false);
    });

    test('returns highlight: true when column J is "Yes"', () => {
      const result = parseRow(makeRow({ highlight: 'Yes' }), 1);
      expect(result.highlight).toBe(true);
    });

    test('returns highlight: true when column J is "yes" (case-insensitive)', () => {
      const result = parseRow(makeRow({ highlight: 'yes' }), 1);
      expect(result.highlight).toBe(true);
    });

    test('returns highlight: true when column J is "YES"', () => {
      const result = parseRow(makeRow({ highlight: 'YES' }), 1);
      expect(result.highlight).toBe(true);
    });

    test('returns highlight: false when column J is "No"', () => {
      const result = parseRow(makeRow({ highlight: 'No' }), 1);
      expect(result.highlight).toBe(false);
    });

    test('returns highlight: false when column J is missing (short row without J/K)', () => {
      const shortRow = ['Test Talk', 'Podcast', 'SDI', '1/1/2026', '', '', 'https://example.com', '', ''];
      const result = parseRow(shortRow, 1);
      expect(result.highlight).toBe(false);
    });
  });

  describe('highlightPriority field (Column K)', () => {
    test('returns highlightPriority: null when column K is empty', () => {
      const result = parseRow(makeRow({ highlightPriority: '' }), 1);
      expect(result.highlightPriority).toBeNull();
    });

    test('returns highlightPriority: 3 when column K is "3"', () => {
      const result = parseRow(makeRow({ highlightPriority: '3' }), 1);
      expect(result.highlightPriority).toBe(3);
    });

    test('returns highlightPriority: 1 when column K is "1"', () => {
      const result = parseRow(makeRow({ highlightPriority: '1' }), 1);
      expect(result.highlightPriority).toBe(1);
    });

    test('returns highlightPriority: null when column K is non-numeric', () => {
      const result = parseRow(makeRow({ highlightPriority: 'high' }), 1);
      expect(result.highlightPriority).toBeNull();
    });

    test('returns highlightPriority: null when column K is missing (short row without K)', () => {
      const shortRow = ['Test Talk', 'Podcast', 'SDI', '1/1/2026', '', '', 'https://example.com', '', '', 'Yes'];
      const result = parseRow(shortRow, 1);
      expect(result.highlightPriority).toBeNull();
    });
  });

  describe('type normalization', () => {
    test('normalizes "Presentation" to "Presentations"', () => {
      const result = parseRow(makeRow({ type: 'Presentation' }), 1);
      expect(result.type).toBe('Presentations');
    });

    test('normalizes "Video - Livestream" to "Video"', () => {
      const result = parseRow(makeRow({ type: 'Video - Livestream' }), 1);
      expect(result.type).toBe('Video');
    });

    test('normalizes "Edited video" to "Video"', () => {
      const result = parseRow(makeRow({ type: 'Edited video' }), 1);
      expect(result.type).toBe('Video');
    });

    test('normalizes "Edited Video" (capital V) to "Video"', () => {
      const result = parseRow(makeRow({ type: 'Edited Video' }), 1);
      expect(result.type).toBe('Video');
    });
  });

  describe('backward compatibility', () => {
    test('parses existing fields correctly alongside new highlight fields', () => {
      const result = parseRow(makeRow({ name: 'My Talk', type: 'Video', link: 'https://youtu.be/abc', highlight: 'Yes', highlightPriority: '5' }), 2);
      expect(result.name).toBe('My Talk');
      expect(result.type).toBe('Video');
      expect(result.link).toBe('https://youtu.be/abc');
      expect(result.highlight).toBe(true);
      expect(result.highlightPriority).toBe(5);
    });

    test('returns null for header row', () => {
      const result = parseRow(['Name', 'Type', 'Show', 'Date', 'Location', 'Confirmed', 'Link', 'Micro.blog URL', 'Posted At', 'Highlight', 'Priority'], 0, true);
      expect(result).toBeNull();
    });
  });
});

describe('needsImage', () => {
  test('returns true for Video type', () => {
    expect(needsImage({ type: 'Video', link: 'https://youtu.be/abc123' })).toBe(true);
  });

  test('returns true for Podcast type', () => {
    expect(needsImage({ type: 'Podcast', link: 'https://softwaredefinedinterviews.com/122' })).toBe(true);
  });

  test('returns true for Presentations type with a link', () => {
    expect(needsImage({ type: 'Presentations', link: 'https://youtu.be/abc123' })).toBe(true);
  });

  test('returns false for Presentations type without a link', () => {
    expect(needsImage({ type: 'Presentations', link: '' })).toBe(false);
  });

  test('returns true for Guest type with link', () => {
    expect(needsImage({ type: 'Guest', link: 'https://youtu.be/abc123' })).toBe(true);
  });

  test('returns false for Guest type without link', () => {
    expect(needsImage({ type: 'Guest', link: '' })).toBe(false);
  });

  test('returns false for Blog type', () => {
    expect(needsImage({ type: 'Blog', link: 'https://example.com' })).toBe(false);
  });

  test('returns true for Podcast type with a link', () => {
    expect(needsImage({ type: 'Podcast', link: 'https://softwaredefinedinterviews.com/122' })).toBe(true);
  });

  test('returns true for Video type regardless of link value', () => {
    expect(needsImage({ type: 'Video', link: 'https://youtu.be/abc' })).toBe(true);
  });

  test('returns false for Tanzu Tuesday videos', () => {
    expect(needsImage({ type: 'Video', show: 'Tanzu Tuesday', link: 'https://youtu.be/abc' })).toBe(false);
  });

  test('returns false for Tanzu Tuesday even with a show name containing extra text', () => {
    expect(needsImage({ type: 'Video', show: 'Tanzu Tuesday - Episode 42', link: 'https://youtu.be/abc' })).toBe(false);
  });

  test('returns true for Presentation type (singular) with a link', () => {
    expect(needsImage({ type: 'Presentation', link: 'https://youtu.be/abc123' })).toBe(true);
  });

  test('returns false for Presentation type (singular) without a link', () => {
    expect(needsImage({ type: 'Presentation', link: '' })).toBe(false);
  });
});

describe('runAboutPageUpdate', () => {
  const sampleRows = [
    { type: 'Video', show: '🌩️ Thunder', date: '1/1/2026' },
    { type: 'Podcast', show: 'Software Defined Interviews', date: '1/15/2026' },
  ];

  test('calls the update function with validRows and a Date', async () => {
    const mockUpdate = jest.fn().mockResolvedValue({ updated: true });
    await runAboutPageUpdate(sampleRows, { updateFn: mockUpdate });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(sampleRows, expect.any(Date));
  });

  test('does not throw when updateFn rejects', async () => {
    const mockUpdate = jest.fn().mockRejectedValue(new Error('XML-RPC timeout'));
    await expect(runAboutPageUpdate(sampleRows, { updateFn: mockUpdate })).resolves.toBeUndefined();
  });

  test('works with empty validRows', async () => {
    const mockUpdate = jest.fn().mockResolvedValue({ updated: false });
    await runAboutPageUpdate([], { updateFn: mockUpdate });
    expect(mockUpdate).toHaveBeenCalledWith([], expect.any(Date));
  });
});

describe('detectChanges', () => {
  const baseRow = { name: 'My Talk', type: 'Video', show: '🌩️ Thunder', date: '4/23/2026',
    confirmed: '', link: 'https://youtu.be/abc' };

  function makePost(content, { category = 'Video', published = '2026-04-23T00:00:00Z' } = {}) {
    return { content, category, published };
  }

  test('returns no changes when content matches exactly', () => {
    const existingContent = '🌩️ Thunder: [My Talk](https://youtu.be/abc)';
    const { needsUpdate, needsRegeneration } = detectChanges(baseRow,
      makePost(existingContent));
    expect(needsRegeneration).toBe(false);
  });

  test('does not flag needsRegeneration when only an img tag was added by backfill', () => {
    const baseContent = '🌩️ Thunder: [My Talk](https://youtu.be/abc)';
    const withImage = baseContent + '\n\n<img src="https://whitneylee.com/uploads/thumb.jpg" width="600">';
    const { needsRegeneration } = detectChanges(baseRow, makePost(withImage));
    expect(needsRegeneration).toBe(false);
  });

  test('still detects genuine title change even when img tag present', () => {
    const oldContent = '🌩️ Thunder: [Old Title](https://youtu.be/abc)\n\n<img src="https://whitneylee.com/uploads/thumb.jpg">';
    const { needsRegeneration } = detectChanges(baseRow, makePost(oldContent));
    expect(needsRegeneration).toBe(true);
  });

  describe('row date', () => {
    const matchingContent = '🌩️ Thunder: [My Talk](https://youtu.be/abc)';

    test.each(['13/17/2025', '2/30/2025'])(
      'does not ask for a delete or regeneration when the row date %s does not exist',
      (date) => {
        const result = detectChanges({ ...baseRow, date }, makePost(matchingContent));
        expect(result.needsRegeneration).toBe(false);
        expect(result.regenerationBlocked).toBe(false);
        expect(result.needsUpdate).toBe(false);
        expect(result.changes.published).toBeUndefined();
      }
    );

    test('an invalid date plus a changed title does not lead to a delete', () => {
      const result = detectChanges({ ...baseRow, name: 'New Title', date: '13/17/2025' },
        makePost(matchingContent));
      expect(result.needsRegeneration).toBe(false);
      expect(result.regenerationBlocked).toBe(true);
    });

    test('an invalid date plus a changed keynote status does not lead to a delete', () => {
      const result = detectChanges({ ...baseRow, confirmed: 'KEYNOTE', date: '2/30/2025' },
        makePost(matchingContent));
      expect(result.needsRegeneration).toBe(false);
      expect(result.regenerationBlocked).toBe(true);
      expect(result.regenerationReason).toBe('keynote status changed (URL slug affected)');
    });

    test('a valid date plus a changed title still sets needsRegeneration', () => {
      const result = detectChanges({ ...baseRow, name: 'New Title' }, makePost(matchingContent));
      expect(result.needsRegeneration).toBe(true);
      expect(result.regenerationBlocked).toBe(false);
      expect(result.regenerationReason).toBe('title or show changed (URL slug affected)');
    });

    test('a real date change still sets needsRegeneration', () => {
      const result = detectChanges({ ...baseRow, date: '4/24/2026' }, makePost(matchingContent));
      expect(result.needsRegeneration).toBe(true);
      expect(result.changes.published).toBe('2026-04-24T12:00:00Z');
    });
  });
});

describe('parseDateToISO', () => {
  test.each(['13/17/2025', '2/30/2025', 'February 30, 2025', '2025-02-30', '2025-13-01', '0/10/2025', '4/0/2025'])(
    'returns null for %s, which is not a real calendar date',
    (date) => {
      expect(parseDateToISO(date)).toBeNull();
    }
  );

  test('accepts a real leap day in every format', () => {
    expect(parseDateToISO('2/29/2024')).toBe('2024-02-29T12:00:00Z');
    expect(parseDateToISO('February 29, 2024')).toBe('2024-02-29T12:00:00Z');
    expect(parseDateToISO('2024-02-29')).toBe('2024-02-29T12:00:00Z');
  });

  test('still accepts ordinary dates in every format', () => {
    expect(parseDateToISO('4/17/2025')).toBe('2025-04-17T12:00:00Z');
    expect(parseDateToISO('01/09/2025')).toBe('2025-01-09T12:00:00Z');
    expect(parseDateToISO('Oct 26, 2025')).toBe('2025-10-26T12:00:00Z');
    expect(parseDateToISO('2025-04-17')).toBe('2025-04-17T12:00:00Z');
  });
});

describe('findOrphanedPosts', () => {
  function makeExisting(entries) {
    return new Map(entries.map(([url, post]) => [url, { content: '', published: '', name: '', ...post }]));
  }

  test('returns an untitled managed-category post whose URL is in no spreadsheet tab', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/2026/01/01/sdi-old.html', { category: 'Podcast' }],
    ]);
    const { orphaned } = findOrphanedPosts(existing, new Set());
    expect(orphaned.map(([url]) => url)).toEqual(['https://whitneylee.com/2026/01/01/sdi-old.html']);
  });

  test('does not return a managed-category post whose URL is in the spreadsheet', () => {
    const url = 'https://whitneylee.com/2026/01/01/sdi-kept.html';
    const existing = makeExisting([[url, { category: 'Video' }]]);
    const { orphaned } = findOrphanedPosts(existing, new Set([url]));
    expect(orphaned).toEqual([]);
  });

  test('does not return an uncategorized post', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/2026/01/01/photo.html', { category: '' }],
    ]);
    const { orphaned, checked } = findOrphanedPosts(existing, new Set());
    expect(orphaned).toEqual([]);
    expect(checked).toBe(0);
  });

  test('does not return a titled Blog post written by hand, and reports it as protected', () => {
    const url = 'https://whitneylee.com/2026/12/17/autoscaling-inference-on-gpus-in.html';
    const existing = makeExisting([
      [url, { category: 'Blog', name: 'Autoscaling Inference on GPUs in Kubernetes' }],
    ]);
    const { orphaned, protectedTitled } = findOrphanedPosts(existing, new Set());
    expect(orphaned).toEqual([]);
    expect(protectedTitled.map(([u]) => u)).toEqual([url]);
  });

  test('treats a whitespace-only title as untitled', () => {
    const url = 'https://whitneylee.com/2026/01/01/blank-title.html';
    const existing = makeExisting([[url, { category: 'Blog', name: '   ' }]]);
    const { orphaned, protectedTitled } = findOrphanedPosts(existing, new Set());
    expect(orphaned.map(([u]) => u)).toEqual([url]);
    expect(protectedTitled).toEqual([]);
  });

  test('counts every managed-category post as checked, titled or not', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/a.html', { category: 'Blog', name: 'Hand-written' }],
      ['https://whitneylee.com/b.html', { category: 'Guest' }],
      ['https://whitneylee.com/c.html', { category: 'Presentations' }],
    ]);
    const { checked, orphaned } = findOrphanedPosts(existing, new Set(['https://whitneylee.com/c.html']));
    expect(checked).toBe(3);
    expect(orphaned.map(([u]) => u)).toEqual(['https://whitneylee.com/b.html']);
  });
});

describe('queryMicroblogPosts', () => {
  const originalFetch = global.fetch;
  const originalToken = process.env.MICROBLOG_APP_TOKEN;

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.MICROBLOG_APP_TOKEN;
    else process.env.MICROBLOG_APP_TOKEN = originalToken;
  });

  test('maps each post title from properties.name, and an empty string when the post has none', async () => {
    process.env.MICROBLOG_APP_TOKEN = 'test-token';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          { properties: { url: ['https://whitneylee.com/titled.html'], name: ['My Essay'], category: ['Photos', 'Blog'], content: ['body'] } },
          { properties: { url: ['https://whitneylee.com/untitled.html'], category: ['Podcast'], content: ['link'] } },
        ],
      }),
    });
    const posts = await queryMicroblogPosts();
    expect(posts.get('https://whitneylee.com/titled.html').name).toBe('My Essay');
    expect(posts.get('https://whitneylee.com/untitled.html').name).toBe('');
    expect(posts.get('https://whitneylee.com/titled.html').categories).toEqual(['Photos', 'Blog']);
    expect(posts.get('https://whitneylee.com/titled.html').category).toBe('Photos');
    expect(posts.get('https://whitneylee.com/untitled.html').categories).toEqual(['Podcast']);
  });
});

describe('isTimeOfDayFallbackSlug', () => {
  test('matches 070000 for a daylight saving time date (12:00 UTC is 07:00 in Chicago)', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/070000.html', '4/17/2025')).toBe(true);
  });

  test('matches 060000 for a standard time date (12:00 UTC is 06:00 in Chicago)', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/01/15/060000.html', '01/15/2025')).toBe(true);
  });

  test('works with the "Month Day, Year" date format', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/070000.html', 'April 17, 2025')).toBe(true);
  });

  test('matches one hour either side of the publish time (DST shift on rebuild)', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/080000.html', '4/17/2025')).toBe(true);
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/060000.html', '4/17/2025')).toBe(true);
  });

  test('does not match a time slug more than an hour from the publish time', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/130000.html', '4/17/2025')).toBe(false);
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/090000.html', '4/17/2025')).toBe(false);
  });

  test('does not match when minutes or seconds differ from the publish time', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/070512.html', '4/17/2025')).toBe(false);
  });

  test('does not match hex-hash or title slugs', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/8e237a.html', '4/17/2025')).toBe(false);
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/thunder-how-thanos-helps-scale.html', '4/17/2025')).toBe(false);
  });

  test('does not match when the date cannot be parsed or the URL is empty', () => {
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/070000.html', 'not a date')).toBe(false);
    // Match the MM/DD/YYYY format but are not real dates
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/070000.html', '13/17/2025')).toBe(false);
    expect(isTimeOfDayFallbackSlug('https://whitneylee.com/2025/04/17/070000.html', '2/30/2025')).toBe(false);
    expect(isTimeOfDayFallbackSlug('', '4/17/2025')).toBe(false);
  });
});

describe('selectRowsToRegenerate', () => {
  function makeParsedRow(rowIndex, microblogUrl, date = '4/17/2025') {
    return { rowIndex, name: `Row ${rowIndex}`, date, microblogUrl };
  }

  test('skips a row whose slug is the time-of-day fallback (row 33, issue #138)', () => {
    const row33 = makeParsedRow(33, 'https://whitneylee.com/2025/04/17/070000.html');
    const { toRegenerate, unfixable } = selectRowsToRegenerate([row33]);
    expect(toRegenerate).toEqual([]);
    expect(unfixable).toEqual([row33]);
  });

  test('skips row 33 after daylight saving time ended and Micro.blog returned 080000', () => {
    // Seen in runs 50518523522 and 50905781754: the same 4/17/2025 post came back as
    // 080000 once DST ended, one hour off its 07:00 CDT publish time.
    const row33 = makeParsedRow(33, 'https://whitneylee.com/2025/04/17/080000.html');
    const { toRegenerate, unfixable } = selectRowsToRegenerate([row33]);
    expect(toRegenerate).toEqual([]);
    expect(unfixable).toEqual([row33]);
  });

  test('still regenerates a row with a short hex-hash slug', () => {
    const hashRow = makeParsedRow(40, 'https://whitneylee.com/2025/04/17/8e237a.html');
    const { toRegenerate, unfixable } = selectRowsToRegenerate([hashRow]);
    expect(toRegenerate).toEqual([hashRow]);
    expect(unfixable).toEqual([]);
  });

  test('still regenerates a time slug that does not match the publish time', () => {
    const otherTime = makeParsedRow(41, 'https://whitneylee.com/2025/04/17/130000.html');
    expect(selectRowsToRegenerate([otherTime]).toRegenerate).toEqual([otherTime]);
  });

  test('does not throw on a row with an invalid date, and still sends it to regeneration', () => {
    const badDate = makeParsedRow(42, 'https://whitneylee.com/2025/04/17/070000.html', '13/17/2025');
    expect(() => selectRowsToRegenerate([badDate])).not.toThrow();
    expect(selectRowsToRegenerate([badDate]).toRegenerate).toEqual([badDate]);
  });

  test('ignores rows with title slugs or no URL', () => {
    const rows = [
      makeParsedRow(1, 'https://whitneylee.com/2025/04/17/thunder-how-thanos-helps-scale.html'),
      makeParsedRow(2, ''),
    ];
    expect(selectRowsToRegenerate(rows)).toEqual({ toRegenerate: [], unfixable: [] });
  });
});
