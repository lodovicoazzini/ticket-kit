import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRANCH_PLACEHOLDERS, branchName, buildFormatClipboard, buildFormatListClipboard, cutText, fieldPlaceholders, fieldText,
  fieldValues, fillTemplate, formatFields, matchFields, parsePlaceholder, placeholderNames, ticketValues,
  unknownPlaceholders,
} from '../lib/format.js';

const ORIGIN = 'https://your-team.atlassian.net';
const HREF = `${ORIGIN}/browse/PAY-1`;

// A slice of /rest/api/3/field: a standard field with an English name, one in Italian, two custom fields.
const FIELDS = [
  { id: 'assignee', name: 'Assignee' },
  { id: 'reporter', name: 'Segnalatore' },
  { id: 'fixVersions', name: 'Fix versions' },
  { id: 'customfield_10050', name: 'Developer', clauseNames: ['cf[10050]', 'Developer', 'Developer[Short text]'] },
  { id: 'customfield_10016', name: 'Story Points' },
  { id: 'customfield_10099', name: 'Developer',
    clauseNames: ['cf[10099]', 'Developer', 'Developer[User Picker (single user)]'] },
];

const ticket = (extra, rest = {}) => ticketValues({ key: 'PAY-1', summary: 'One', ...rest, extra }, ORIGIN);

test('placeholder names may hold spaces, and only those not built in are Jira fields', () => {
  assert.deepEqual(placeholderNames('{key} { Story Points } {}'), ['key', 'Story Points']);
  assert.deepEqual(fieldPlaceholders('{Key} {Developer} {assignee}', '{developer} {Story Points} {URL}'),
    ['Developer', 'assignee', 'Story Points']);
  assert.deepEqual(formatFields({ kind: 'rich', template: '{key}', plain: '{Developer}' }), ['Developer']);
  assert.deepEqual(formatFields({ kind: 'plain', template: '{key}', plain: '{Developer}' }), []);
});

test('fields match by ID first, then by name, without regard to case; the first of two names wins', () => {
  const { ids, missing } = matchFields(['assignee', 'Reporter', 'segnalatore', 'developer', 'Story Points', 'Develper'], FIELDS);
  assert.deepEqual(ids, {
    assignee: 'assignee',
    reporter: 'reporter',
    segnalatore: 'reporter',
    developer: 'customfield_10050',
    'story points': 'customfield_10016',
  });
  assert.deepEqual(missing, ['Develper']);
});

test('a name as JQL writes it picks one of two fields that share a name', () => {
  const { ids, missing } = matchFields(['Developer[User Picker (single user)]', 'cf[10050]', 'developer[short TEXT]'], FIELDS);
  assert.deepEqual(ids, {
    'developer[user picker (single user)]': 'customfield_10099',
    'cf[10050]': 'customfield_10050',
    'developer[short text]': 'customfield_10050',
  });
  assert.deepEqual(missing, []);
  const values = ticket({ 'developer[user picker (single user)]': 'Marco Bianchi' });
  assert.equal(fillTemplate('{key} ({assignee|Developer[User Picker (single user)]:5})', values), 'PAY-1 (Marco)');
  assert.deepEqual(fieldPlaceholders('{Developer[User Picker (single user)]}'), ['Developer[User Picker (single user)]']);
});

test('a JQL name inside the text of a [text](url) part keeps the link intact', () => {
  const values = ticket({ 'cf[10213]': 'Marco Bianchi', 'developer[user picker (single user)]': 'Marco Bianchi' });
  const rich = (template) => buildFormatClipboard({ kind: 'rich', template, plain: '{key}' }, values).html;
  assert.equal(rich('[{cf[10213]}]({url}) {key}'), `<a href="${HREF}">Marco Bianchi</a> PAY-1`);
  assert.equal(rich('{key} [{Developer[User Picker (single user)]}]({url})'), `PAY-1 <a href="${HREF}">Marco Bianchi</a>`);
  assert.equal(rich('[{key}] {summary}'), `<a href="${HREF}">[PAY-1] One</a>`);
});

test('field values become one line of text', () => {
  assert.equal(fieldText(null), '');
  assert.equal(fieldText('2026-12-23'), '2026-12-23');
  assert.equal(fieldText(5), '5');
  assert.equal(fieldText({ accountId: 'x', displayName: 'Anna Keller' }), 'Anna Keller');
  assert.equal(fieldText({ id: '1', value: 'Backend' }), 'Backend');
  assert.equal(fieldText({ value: 'EU', child: { value: 'Zurich' } }), 'EU - Zurich');
  assert.equal(fieldText({ id: '3', name: 'High' }), 'High');
  assert.equal(fieldText({ id: '10', key: 'PAY-1200', fields: { summary: 'Epic' } }), 'PAY-1200');
  assert.equal(fieldText(['refunds', 'csv']), 'refunds, csv');
  assert.equal(fieldText([{ name: '2026.12' }, { name: '2027.01' }]), '2026.12, 2027.01');
  assert.equal(fieldText({ type: 'doc', version: 1, content: [] }), '');
  assert.equal(fieldText({ originalEstimate: '1d' }), '');
  assert.deepEqual(fieldValues({ assignee: { displayName: 'Anna Keller' } }, { assignee: 'assignee', developer: 'customfield_1' }),
    { assignee: 'Anna Keller', developer: '' });
});

test('fields fill in by name; built-in placeholders win over a field with the same name', () => {
  const values = ticket({ assignee: 'Anna Keller', developer: 'Marco Bianchi', 'story points': '5', summary: 'nope' });
  assert.equal(fillTemplate('{key} {Summary} ({assignee}, dev {Developer}, {Story Points} SP) {Nope}', values),
    'PAY-1 One (Anna Keller, dev Marco Bianchi, 5 SP) {Nope}');
});

test('an empty field takes the separator next to it, and brackets left empty', () => {
  const values = ticket({ assignee: '', developer: 'Marco Bianchi', labels: '' });
  assert.equal(fillTemplate('{key} ({assignee}, dev {developer})', values), 'PAY-1 (dev Marco Bianchi)');
  assert.equal(fillTemplate('{key} ({developer}, {assignee})', values), 'PAY-1 (Marco Bianchi)');
  assert.equal(fillTemplate('{key} ({assignee})', values), 'PAY-1');
  assert.equal(fillTemplate('{key} [{labels}] {summary}', values), 'PAY-1 One');
  assert.equal(fillTemplate('{assignee} - {key} - {labels} - {summary}', values), 'PAY-1 - One');
  assert.equal(fillTemplate('{key} {assignee} {summary}', values), 'PAY-1 One');
  assert.equal(fillTemplate('{key}: {assignee} | {labels}', values), 'PAY-1');
  assert.equal(fillTemplate('[{assignee}]({url})', values, { markdown: true }), `[](${HREF})`);
});

test('in rich formats an empty field drops its link and the separators left at either end', () => {
  const values = ticket({ assignee: '' });
  const rich = (template) => buildFormatClipboard({ kind: 'rich', template, plain: '{key}' }, values).html;
  assert.equal(rich('[{assignee}]({url}) - {key}'), `<a href="${HREF}">PAY-1</a>`);
  assert.equal(rich('[{key}]({url}) - {summary} ({assignee})'), `<a href="${HREF}">PAY-1</a> - One`);
  assert.equal(rich('{key} - {assignee}'), `<a href="${HREF}">PAY-1</a>`);
});

test('a copied list fills each ticket\'s own fields', () => {
  const issues = [
    { key: 'PAY-1', summary: 'One', extra: { assignee: 'Anna Keller' } },
    { key: 'PAY-2', summary: 'Two', extra: { assignee: '' } },
  ];
  const list = buildFormatListClipboard({ kind: 'plain', template: '{key} {summary} ({assignee})', plain: '', list: 'lines' },
    issues, ORIGIN);
  assert.equal(list.text, 'PAY-1 One (Anna Keller)\nPAY-2 Two');
});

test('a colon and a number keep only that many characters', () => {
  const values = ticket({ developer: 'Marco Bianchi', 'story points': '13' },
    { summary: 'Refund export skips orders with "&" in the [customer] name' });
  assert.equal(fillTemplate('{summary:5}', values), 'Refun');
  assert.equal(fillTemplate('{key} {summary:30}', values), 'PAY-1 Refund export skips orders wit');
  assert.equal(fillTemplate('{Developer:5} {Story Points:3} { summary : 6 }', values), 'Marco 13 Refund');
  assert.equal(fillTemplate('{summary:7}|', values), 'Refund|');
  assert.equal(fillTemplate('{url:10}', values), HREF);
  assert.equal(fillTemplate('{summary:0} {summary:x}', values), '{summary:0} {summary:x}');
  assert.equal(fillTemplate('[{summary:44}]({url})', values, { markdown: true }),
    `[Refund export skips orders with "&" in the \\[](${HREF})`);
  assert.deepEqual(placeholderNames('{Developer:5} {summary:30}'), ['Developer', 'summary']);
  assert.deepEqual(fieldPlaceholders('{Developer:5} {summary:30}'), ['Developer']);
  assert.deepEqual(parsePlaceholder('Story Points : 3'), { choices: [{ name: 'Story Points' }], max: 3 });
  assert.deepEqual(parsePlaceholder(':3'), { choices: [{ name: ':3' }], max: null });
});

test('a cut counts characters as a reader sees them', () => {
  assert.equal(cutText('Café 👩‍💻 ok', 6), 'Café 👩‍💻');
  assert.equal(cutText('short', 10), 'short');
});

test('a limited summary still counts as using the summary', () => {
  const clip = buildFormatClipboard({ kind: 'plain', template: '{key} {Summary:5}', plain: '' }, ticket({}));
  assert.equal(clip.usesSummary, true);
});

test('branch names take a limit on summary and type, cut at a whole word; prefix and key are never cut', () => {
  const name = (template) => branchName('bugfix', 'PAY-1284', 'Refund export skips orders with an ampersand',
    { template, type: 'User Story' });
  assert.equal(name('{prefix}/{key}-{summary:20}'), 'bugfix/PAY-1284-refund-export-skips');
  assert.equal(name('{prefix}/{key}-{summary}'), 'bugfix/PAY-1284-refund-export-skips-orders-with-an');
  assert.equal(name('{type:4}/{key:3}-{summary:3}'), 'user/PAY-1284-ref');
  assert.equal(name('{prefix:2}/{key}'), 'bugfix/PAY-1284');
  assert.deepEqual(unknownPlaceholders('{prefix}/{key}-{summary:20}-{nope:3}', BRANCH_PLACEHOLDERS), ['nope']);
});

test('names separated by | are tried in turn, and quoted text is a last choice', () => {
  const fill = (template, extra, rest) => fillTemplate(template, ticket(extra, rest));
  const anna = { assignee: 'Anna Keller', developer: 'Marco Bianchi' };
  const unassigned = { assignee: '', developer: 'Luca Moretti' };
  const nobody = { assignee: '', developer: '' };
  assert.equal(fill('{key} ({assignee|Developer})', anna), 'PAY-1 (Anna Keller)');
  assert.equal(fill('{key} ({assignee|Developer})', unassigned), 'PAY-1 (Luca Moretti)');
  assert.equal(fill('{key} ({assignee|Developer})', nobody), 'PAY-1');
  assert.equal(fill('{key} ({ assignee | Developer | "nobody yet" })', nobody), 'PAY-1 (nobody yet)');
  assert.equal(fill('{assignee|Developer:5}', anna), 'Anna');
  assert.equal(fill('{assignee|Developer:4}', unassigned), 'Luca');
  assert.equal(fill('{Nope|Developer}', unassigned), 'Luca Moretti');
  assert.equal(fill('{Nope|Other}', unassigned), '{Nope|Other}');
  assert.equal(fill('{Nope|"none"}', unassigned), 'none');
  assert.equal(fill('{key} - {summary|"no summary"}', {}, { summary: '' }), 'PAY-1 - no summary');
  assert.equal(fill('{"[draft]"} {key}', {}), '[draft] PAY-1');
  assert.equal(fillTemplate('[{assignee|"[none]"}]({url})', ticket(nobody), { markdown: true }), `[\\[none\\]](${HREF})`);
  assert.deepEqual(placeholderNames('{assignee|Developer|"nobody"} {key}'), ['assignee', 'Developer', 'key']);
  assert.deepEqual(fieldPlaceholders('{assignee|Developer|"nobody"}'), ['assignee', 'Developer']);
});

test('a summary with quoted text to fall back on no longer counts as needing the summary', () => {
  const uses = (template) => buildFormatClipboard({ kind: 'plain', template, plain: '' }, ticket({})).usesSummary;
  assert.equal(uses('{key} {summary|Developer}'), true);
  assert.equal(uses('{key} {summary|"untitled"}'), false);
});
