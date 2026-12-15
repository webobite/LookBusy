import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedNotionPath, isNotionId, isSafeNotionUrl, notionFetch } from '../dist/src/notion.js';

const ID = '0123456789abcdef0123456789abcdef';
const UUID = '01234567-89ab-cdef-0123-456789abcdef';

test('isNotionId accepts plain and dashed IDs only', () => {
  assert.ok(isNotionId(ID));
  assert.ok(isNotionId(UUID));
  assert.ok(isNotionId(ID.toUpperCase()));
  for (const bad of ['', 'abc', `${ID}0`, '../users', `${ID}/../users`, 'https://www.notion.so/x']) {
    assert.equal(isNotionId(bad), false, bad);
  }
});

test('only the API paths LookBusy uses are allowed', () => {
  for (const ok of ['/search', '/pages', `/pages/${ID}`, '/databases', `/databases/${UUID}`, `/databases/${ID}/query`, `/blocks/${ID}`]) {
    assert.ok(isAllowedNotionPath(ok), ok);
  }
  for (const bad of [
    '/users', '/databases/../users', '/databases/abc/query', `/databases/${ID}/query?x=1`,
    `/databases/${ID}#x`, `/pages/${ID}/properties`, '//evil.example/x', `/databases/${ID}%2F..%2Fusers`
  ]) {
    assert.equal(isAllowedNotionPath(bad), false, bad);
  }
});

test('notionFetch refuses a malformed ID without making a request', async () => {
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('should not be called'); };
  try {
    const res = await notionFetch('secret', 'POST', '/databases/../users/query');
    assert.equal(res.ok, false);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = original;
  }
});

test('isSafeNotionUrl allows https Notion links only', () => {
  assert.ok(isSafeNotionUrl('https://www.notion.so/abc'));
  assert.ok(isSafeNotionUrl('https://team.notion.site/abc'));
  for (const bad of ['javascript:alert(1)', 'http://www.notion.so/abc', 'https://notion.so.evil.example/', 'https://evilnotion.so/', 'not a url']) {
    assert.equal(isSafeNotionUrl(bad), false, bad);
  }
});
