import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WHATS_NEW, WHATS_NEW_SHOWS, compareVersions, nextNewsState, pendingNews, whatsNewAfter,
} from '../lib/format.js';

const NOTES = [
  { version: '1.8', text: 'Eight' },
  { version: '1.6', text: 'Six' },
];

test('versions compare by number, missing parts count as 0', () => {
  assert.ok(compareVersions('1.6', '1.4.0') > 0);
  assert.ok(compareVersions('1.10', '1.9.9') > 0);
  assert.equal(compareVersions('1.6', '1.6.0'), 0);
  assert.ok(compareVersions('1.6.0', '1.6.1') < 0);
});

test('an update gets the newest note released after the version it had', () => {
  assert.equal(whatsNewAfter('1.4.0', NOTES).version, '1.8');
  assert.equal(whatsNewAfter('1.7.2', NOTES).version, '1.8');
  assert.equal(whatsNewAfter('1.8.0', NOTES), null);
  assert.equal(whatsNewAfter('1.6.0', [NOTES[1]]), null);
  assert.equal(whatsNewAfter(undefined, NOTES), null);
});

test('the note shows until dismissed or shown five times', () => {
  let state = { version: '1.6', shown: 0, dismissed: false };
  for (let i = 0; i < WHATS_NEW_SHOWS; i++) {
    assert.equal(pendingNews(state, NOTES)?.text, 'Six');
    state = nextNewsState(state, 'seen');
  }
  assert.equal(pendingNews(state, NOTES), null);
  assert.equal(pendingNews(nextNewsState({ version: '1.6', shown: 0 }, 'dismiss'), NOTES), null);
  assert.equal(pendingNews(undefined, NOTES), null);
  assert.equal(pendingNews({ version: '0.9', shown: 0 }, NOTES), null);
});

test('updating from 1.4 to this release brings this release\'s note', () => {
  const { version } = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const note = whatsNewAfter('1.4.0');
  assert.ok(note, 'no What\'s new note for an update from 1.4');
  assert.equal(compareVersions(note.version, version) <= 0, true);
  assert.equal(note, WHATS_NEW[0]);
  assert.ok(note.link);
});
