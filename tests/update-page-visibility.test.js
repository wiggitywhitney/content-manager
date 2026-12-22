// ABOUTME: Unit tests for update-page-visibility.js — covers which posts count toward a category's activity,
// ABOUTME: including titled posts written by hand on Micro.blog that have no spreadsheet row.
'use strict';

const { calculateCategoryActivity, titledCategoryPosts } = require('../src/update-page-visibility');

function makeRow(type, date, rowIndex = 2) {
  return { type, date, rowIndex };
}

describe('titledCategoryPosts', () => {
  function makeExisting(entries) {
    return new Map(entries.map(([url, post]) => [url, { content: '', name: '', published: '', category: '', ...post }]));
  }

  test('returns titled posts in a managed category with their publish date', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/2026/12/22/gpu.html', { category: 'Blog', name: 'Autoscaling Inference on GPUs', published: '2026-12-22T13:32:08+00:00' }],
    ]);
    const posts = titledCategoryPosts(existing);
    expect(posts).toEqual([
      { url: 'https://whitneylee.com/2026/12/22/gpu.html', category: 'Blog', date: new Date('2026-12-22T13:32:08+00:00') },
    ]);
  });

  test('ignores untitled posts, which the sync creates from spreadsheet rows', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/a.html', { category: 'Blog', name: '', published: '2026-12-01T12:00:00+00:00' }],
      ['https://whitneylee.com/b.html', { category: 'Blog', name: '   ', published: '2026-12-01T12:00:00+00:00' }],
    ]);
    expect(titledCategoryPosts(existing)).toEqual([]);
  });

  test('ignores titled posts outside the managed categories', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/c.html', { category: '', name: 'A personal essay', published: '2026-12-01T12:00:00+00:00' }],
      ['https://whitneylee.com/d.html', { category: 'Photos', name: 'Trip', published: '2026-12-01T12:00:00+00:00' }],
    ]);
    expect(titledCategoryPosts(existing)).toEqual([]);
  });

  test('counts a titled post once in each managed category it belongs to', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/multi.html', { category: 'Photos', categories: ['Photos', 'Blog', 'Guest'], name: 'Two hats', published: '2026-12-01T12:00:00+00:00' }],
    ]);
    const posts = titledCategoryPosts(existing);
    expect(posts.map(p => p.category)).toEqual(['Blog', 'Guest']);
  });

  test('throws on a titled managed post with an unparseable publish date', () => {
    const existing = makeExisting([
      ['https://whitneylee.com/e.html', { category: 'Blog', name: 'Bad date', published: 'not-a-date' }],
    ]);
    expect(() => titledCategoryPosts(existing)).toThrow(/https:\/\/whitneylee\.com\/e\.html/);
  });
});

describe('calculateCategoryActivity', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(Date.parse('2026-12-22T15:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('marks a category inactive when its newest spreadsheet row is 180+ days old and no titled post exists', () => {
    const activity = calculateCategoryActivity([makeRow('Blog', '02/19/2026')]);
    expect(activity.Blog.isInactive).toBe(true);
    expect(activity.Blog.postCount).toBe(1);
  });

  test('marks a category active when a recent titled post exists, even if its spreadsheet rows are old', () => {
    const activity = calculateCategoryActivity(
      [makeRow('Blog', '02/19/2026')],
      [{ url: 'https://whitneylee.com/2026/12/22/gpu.html', category: 'Blog', date: new Date('2026-12-22T13:32:08Z') }]
    );
    expect(activity.Blog.isInactive).toBe(false);
    expect(activity.Blog.daysSincePost).toBe(0);
    expect(activity.Blog.postCount).toBe(2);
  });

  test('marks a category active from a titled post alone when it has no spreadsheet rows', () => {
    const activity = calculateCategoryActivity(
      [],
      [{ url: 'https://whitneylee.com/x.html', category: 'Guest', date: new Date('2026-12-01T12:00:00Z') }]
    );
    expect(activity.Guest.isInactive).toBe(false);
    expect(activity.Guest.postCount).toBe(1);
  });

  test('keeps the newer spreadsheet date when the titled post is older', () => {
    const activity = calculateCategoryActivity(
      [makeRow('Video', '12/20/2026')],
      [{ url: 'https://whitneylee.com/old.html', category: 'Video', date: new Date('2025-01-01T12:00:00Z') }]
    );
    expect(activity.Video.lastPostDateString).toBe('12/20/2026');
    expect(activity.Video.daysSincePost).toBe(2);
  });

  test('leaves other categories unaffected by a titled post', () => {
    const activity = calculateCategoryActivity(
      [makeRow('Podcast', '01/01/2026')],
      [{ url: 'https://whitneylee.com/gpu.html', category: 'Blog', date: new Date('2026-12-22T13:32:08Z') }]
    );
    expect(activity.Podcast.isInactive).toBe(true);
  });
});
