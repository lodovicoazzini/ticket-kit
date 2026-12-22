import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FORMATS, FORMAT_MAX, assigneeJql, buildFormatClipboard, buildFormatListClipboard, extractBoard, findFormat,
  formatsFromLegacy, normalizeFormats, settingsFrom, ticketValues,
} from '../lib/format.js';

const ORIGIN = 'https://your-team.atlassian.net';
const ISSUES = [
  { key: 'PAY-1284', summary: 'Refund [export]' },
  { key: 'PAY-1290', summary: 'Two' },
  { key: 'PAY-1302', summary: 'Three' },
];
const KEY = DEFAULT_FORMATS.find((f) => f.id === 'key');

test('the Key format copies the key alone', () => {
  const clip = buildFormatClipboard(KEY, ticketValues({ key: 'PAY-1284', summary: 'x' }, ORIGIN));
  assert.equal(clip.text, 'PAY-1284');
  assert.equal(clip.html, undefined);
  assert.equal(clip.usesSummary, false);
});

test('a list of keys pastes one per line, comma-separated or as "- " lines', () => {
  assert.equal(buildFormatListClipboard(KEY, ISSUES, ORIGIN).text, 'PAY-1284\nPAY-1290\nPAY-1302');
  assert.equal(buildFormatListClipboard({ ...KEY, list: 'comma' }, ISSUES, ORIGIN).text, 'PAY-1284, PAY-1290, PAY-1302');
  assert.equal(buildFormatListClipboard({ ...KEY, list: 'bullets' }, ISSUES, ORIGIN).text, '- PAY-1284\n- PAY-1290\n- PAY-1302');
});

test('a rich list joins links as bullets, line breaks or commas', () => {
  const link = { ...DEFAULT_FORMATS[0], template: '[{key}]({url})', plain: '{key}' };
  const two = ISSUES.slice(0, 2);
  const a = (k) => `<a href="${ORIGIN}/browse/${k}">${k}</a>`;
  assert.deepEqual(buildFormatListClipboard(link, two, ORIGIN),
    { html: `<ul><li>${a('PAY-1284')}</li><li>${a('PAY-1290')}</li></ul>`, text: 'PAY-1284\nPAY-1290' });
  assert.deepEqual(buildFormatListClipboard({ ...link, list: 'lines' }, two, ORIGIN),
    { html: `${a('PAY-1284')}<br>${a('PAY-1290')}`, text: 'PAY-1284\nPAY-1290' });
  assert.deepEqual(buildFormatListClipboard({ ...link, list: 'comma' }, two, ORIGIN),
    { html: `${a('PAY-1284')}, ${a('PAY-1290')}`, text: 'PAY-1284, PAY-1290' });
});

test('a Markdown format escapes brackets in values; a plain one leaves them', () => {
  const values = ticketValues(ISSUES[0], ORIGIN);
  assert.equal(buildFormatClipboard({ id: 'm', kind: 'markdown', template: '{key} {summary}', plain: '', list: 'lines' }, values).text,
    'PAY-1284 Refund \\[export\\]');
  assert.equal(buildFormatClipboard({ id: 'p', kind: 'plain', template: '{key} {summary}', plain: '', list: 'lines' }, values).text,
    'PAY-1284 Refund [export]');
});

test('stored formats are cleaned: unknown kinds, missing fields, duplicate ids, too many', () => {
  const formats = normalizeFormats([
    { id: 'a', name: ' Slack ', kind: 'markdown', template: '<{url}|{key}>' },
    { id: 'a', name: '', kind: 'html', template: '{key}', list: 'tabs' },
    null,
    { id: '../x', template: 5 },
  ]);
  assert.deepEqual(formats, [
    { id: 'a', name: 'Slack', kind: 'markdown', template: '<{url}|{key}>', plain: '', list: 'bullets' },
    { id: 'ax', name: 'Format 2', kind: 'plain', template: '{key}', plain: '', list: 'lines' },
    { id: 'f3', name: 'Format 3', kind: 'plain', template: '5', plain: '', list: 'lines' },
  ]);
  assert.equal(normalizeFormats(Array.from({ length: 30 }, (_, i) => ({ id: `f${i}` }))).length, FORMAT_MAX);
  assert.deepEqual(normalizeFormats([]), DEFAULT_FORMATS.map((f) => ({ ...f })));
  assert.deepEqual(normalizeFormats('nonsense'), DEFAULT_FORMATS.map((f) => ({ ...f })));
});

test('1.4 templates become the first three formats, and Key is added', () => {
  const formats = formatsFromLegacy({ linkText: '[{key}]({url}) - {summary}', plainText: '{key}', url: '{url}?x' });
  assert.deepEqual(formats.map((f) => [f.id, f.template, f.plain]), [
    ['link', '[{key}]({url}) - {summary}', '{key}'],
    ['markdown', '[{key} - {summary}]({url})', ''],
    ['url', '{url}?x', ''],
    ['key', '{key}', ''],
  ]);
  assert.deepEqual(settingsFrom({}).formats, DEFAULT_FORMATS.map((f) => ({ ...f })));
  assert.equal(settingsFrom({ linkText: '{key}' }).formats[0].template, '{key}');
  // Saved formats win over leftover 1.4 keys.
  assert.equal(settingsFrom({ linkText: '{key}', formats: [{ id: 'x', kind: 'plain', template: '{url}' }] }).formats[0].id, 'x');
  assert.equal(settingsFrom({ branchRules: 'Task = chore', linkText: 'x' }).branchRules, 'Task = chore');
  assert.equal('linkText' in settingsFrom({ linkText: 'x' }), false);
});

test('findFormat falls back to the first format', () => {
  const formats = normalizeFormats([{ id: 'a' }, { id: 'b' }]);
  assert.equal(findFormat(formats, 'b').id, 'b');
  assert.equal(findFormat(formats, 'gone').id, 'a');
  assert.equal(findFormat(formats, undefined).id, 'a');
});

test('extractBoard reads the board and the filters switched on above it', () => {
  assert.deepEqual(extractBoard(`${ORIGIN}/jira/software/c/projects/PAY/boards/19`),
    { boardId: '19', quickFilters: [], filterJql: '', assignees: [], assigneeJql: '', ignored: [] });
  assert.equal(extractBoard(`${ORIGIN}/jira/software/projects/PAY/boards/3/`).boardId, '3');
  assert.equal(extractBoard(`${ORIGIN}/jira/software/c/projects/PAY/boards/19?selectedIssue=PAY-1`).boardId, '19');
  assert.equal(extractBoard(`${ORIGIN}/secure/RapidBoard.jspa?rapidView=7`).boardId, '7');
  const filtered = extractBoard(`${ORIGIN}/jira/software/c/projects/PAY/boards/19?quickFilter=12&quickFilter=40&assignee=557058%3Aabc&assignee=unassigned&text=refund`);
  assert.deepEqual(filtered.quickFilters, ['12', '40']);
  assert.deepEqual(filtered.assignees, ['557058:abc', 'unassigned']);
  assert.equal(filtered.assigneeJql, '(assignee in ("557058:abc") OR assignee is EMPTY)');
  assert.deepEqual(filtered.ignored, ['the search box']);
  // The board's Filter button puts its JQL in the address.
  const jql = extractBoard(`${ORIGIN}/jira/software/projects/PAY/boards/21?filter=(assignee%20%3D%2062e8cd07%20OR%20Reviewer%20%3D%2062e8cd07)&groupBy=subtask&sprint=`);
  assert.equal(jql.boardId, '21');
  assert.equal(jql.filterJql, '(assignee = 62e8cd07 OR Reviewer = 62e8cd07)');
  assert.deepEqual(jql.ignored, []);
});

test('extractBoard ignores backlogs, timelines and pages that are not boards', () => {
  for (const url of [
    `${ORIGIN}/jira/software/c/projects/PAY/boards/19/backlog`,
    `${ORIGIN}/jira/software/c/projects/PAY/boards/19/timeline`,
    `${ORIGIN}/secure/RapidBoard.jspa?rapidView=7&view=planning`,
    `${ORIGIN}/issues/?jql=project%20%3D%20PAY`,
    `${ORIGIN}/browse/PAY-1`,
    'not a url',
  ]) assert.equal(extractBoard(url), null, url);
});

test('assignee JQL quotes account ids', () => {
  assert.equal(assigneeJql([]), '');
  assert.equal(assigneeJql(['a1', 'b2']), 'assignee in ("a1", "b2")');
  assert.equal(assigneeJql(['unassigned']), 'assignee is EMPTY');
});
