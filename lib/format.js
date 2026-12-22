// Pure helpers shared by the service worker, the options page and the tests.
// Nothing in this file touches chrome.*, so Node can import it.

export const PLACEHOLDERS = ['key', 'summary', 'url', 'type', 'status', 'project'];
export const BRANCH_PLACEHOLDERS = ['prefix', 'key', 'summary', 'type'];

export const FORMAT_KINDS = ['rich', 'markdown', 'plain'];
export const LIST_STYLES = ['bullets', 'lines', 'comma'];
export const FORMAT_MAX = 20;
// Formats 1 to 5 each have a shortcut, by their place in the list. copy-link keeps its old name,
// so a key bound to it before formats existed still works.
export const FORMAT_COMMANDS = ['copy-link', 'copy-format-2', 'copy-format-3', 'copy-format-4', 'copy-format-5'];

/**
 * A format turns one ticket into clipboard text.
 *   kind 'rich'      template is the link text (rich editors), plain the plain-text version
 *   kind 'markdown'  template is plain text; brackets in values are escaped, the URL isn't
 *   kind 'plain'     template is plain text, values as they are
 * list says how several tickets join: 'bullets', 'lines' or 'comma'.
 */
export const DEFAULT_FORMATS = Object.freeze([
  { id: 'link', name: 'Link', kind: 'rich', template: '{key} - {summary}', plain: '{key} - {summary}', list: 'bullets' },
  { id: 'markdown', name: 'Markdown', kind: 'markdown', template: '[{key} - {summary}]({url})', plain: '', list: 'bullets' },
  { id: 'url', name: 'URL', kind: 'plain', template: '{url}', plain: '', list: 'lines' },
  { id: 'key', name: 'Key', kind: 'plain', template: '{key}', plain: '', list: 'lines' },
].map((f) => Object.freeze(f)));

export const DEFAULT_SETTINGS = Object.freeze({
  formats: DEFAULT_FORMATS,
  jiraSite: '',
  branchTemplate: '{prefix}/{key}-{summary}',
  branchDefaultPrefix: 'feature',
  branchRules: 'Bug = bugfix',
  prShortcut: 'list',
});

// Up to 1.4 the formats were four fixed settings. settingsFrom() turns them into formats.
export const LEGACY_FORMAT_KEYS = ['linkText', 'plainText', 'markdown', 'url'];

export const BRANCH_SLUG_MAX = 40;
export const LIST_MAX = 100;
// Opening tickets or pull requests in tabs stops here, so a long column can't flood the browser.
export const OPEN_TABS_MAX = 20;

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

/**
 * Returns the issue key a Jira URL points at, or null.
 *
 * URL shapes seen on Jira Cloud in November 2026:
 *   /jira/browse/PAY-1284                                           full issue view
 *   /browse/PAY-1284                                                key link on a board card
 *   /jira/software/c/projects/PAY/boards/19?selectedIssue=PAY-1284  board, ticket open in a modal
 *   /issues?jql=...&selectedIssue=PAY-1284                          search, detail view
 * Service desk queues end the path with the key.
 */
export function extractKey(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const selected = url.searchParams.get('selectedIssue')?.toUpperCase();
  if (selected && KEY_RE.test(selected)) return selected;

  const browse = url.pathname.match(/\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)\/?$/);
  if (browse) return browse[1].toUpperCase();

  if (url.pathname.startsWith('/jira/')) {
    const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
    if (KEY_RE.test(last)) return last;
  }
  return null;
}

export function issueUrl(origin, key) {
  return `${origin}/browse/${key}`;
}

/**
 * What the notice says after opening tickets in tabs, or null when every ticket opened.
 * total is the number of tickets there were, when known; more says there were others past them.
 * where names the column ("Done", "the board"); without it the tickets came from a search.
 */
export function openTabsNotice({ opened, total, more = false, where }, max = OPEN_TABS_MAX) {
  const left = Number.isInteger(total) ? total - opened : null;
  if (!(left > 0) && !(left === null && more)) return null;
  const detail = `${left ? `The other ${left} stay` : 'The others stay'} closed. The cap is ${max} tabs.`;
  const title = where
    ? `Opened the first ${opened}${left ? ` of ${total}` : ''} tickets from ${where}`
    : `Opened the first ${opened}${left ? ` of ${total}` : ''} tickets of this search`;
  return { title, detail };
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// Brackets in link text break "[text](url)" when they are unbalanced, so escape them all.
export function escapeMarkdown(value) {
  return String(value).replace(/[\\[\]]/g, '\\$&');
}

// A branch template placeholder: a word, maybe with a maximum length, like {summary:20}.
const BRANCH_PLACEHOLDER = /\{(\w+)(?::([1-9]\d{0,3}))?\}/g;

/** Placeholders in the branch template that it doesn't know. Formats take any Jira field instead. */
export function unknownPlaceholders(template, known = PLACEHOLDERS) {
  const names = [...template.matchAll(BRANCH_PLACEHOLDER)].map((m) => m[1]);
  return [...new Set(names.filter((name) => !known.includes(name)))];
}

// In a format, a placeholder is any name in braces, so Jira fields like {Story Points} work too.
// Names separated by | are tried in turn, and text in quotes is a last choice: {assignee|Developer|"nobody"}.
// A colon and a number at the end set a maximum length: {summary:30}.
const PLACEHOLDER = /\{([^{}\n]{1,200})\}/g;
const LIMIT = /^(.*?)\s*:\s*([1-9]\d{0,3})$/;

/**
 * What is inside a placeholder's braces: { choices, max }. Each choice is { name } or, for text in
 * double quotes, { text }. max is null when there is no limit.
 */
export function parsePlaceholder(inside) {
  let body = String(inside).trim();
  let max = null;
  const m = body.match(LIMIT);
  if (m && m[1]) {
    body = m[1];
    max = Number(m[2]);
  }
  const choices = body.split('|').map((c) => c.trim()).filter(Boolean).map((c) => {
    const quoted = c.match(/^"(.*)"$/);
    return quoted ? { text: quoted[1] } : { name: c };
  });
  return { choices, max };
}

/** The names in a template's braces, trimmed and without their limit, in order. Quoted text isn't a name. */
export function placeholderNames(template) {
  return [...String(template ?? '').matchAll(PLACEHOLDER)]
    .flatMap((m) => parsePlaceholder(m[1]).choices.map((c) => c.name))
    .filter(Boolean);
}

/**
 * The first `max` characters of a value, as a reader counts them: an accented letter or an emoji is one.
 * Spaces left at the end of a cut go.
 */
export function cutText(value, max) {
  const text = String(value);
  if (!max || text.length <= max) return text;
  const chars = [...new Intl.Segmenter().segment(text)].map((s) => s.segment);
  return chars.length <= max ? text : chars.slice(0, max).join('').trimEnd();
}

/**
 * The Jira fields some templates name: every placeholder that isn't built in, once each.
 * Case doesn't matter, so {Developer} and {developer} count once, spelled as first written.
 */
export function fieldPlaceholders(...templates) {
  const seen = new Map();
  for (const name of templates.flatMap(placeholderNames)) {
    const lower = name.toLowerCase();
    if (!PLACEHOLDERS.includes(lower) && !seen.has(lower)) seen.set(lower, name);
  }
  return [...seen.values()];
}

/** The Jira fields a format names, in its template and, for a rich format, its plain-text version. */
export function formatFields(format) {
  return fieldPlaceholders(format.template, format.kind === 'rich' ? format.plain : '');
}

/**
 * Finds field names in the site's field list ([{ id, name, clauseNames }] from /rest/api/3/field).
 * A name matches a field's ID first, so {assignee} works whatever language Jira is in, then its
 * name as Jira shows it, then a name JQL uses for it, such as "Developer[User Picker (single user)]"
 * or "cf[10213]", which tell apart fields that share a name. Case doesn't matter. When two fields
 * still match, the first one wins.
 * Returns { ids: { lowercase name: field ID }, missing: [names as written] }.
 */
export function matchFields(names, fields) {
  const ids = {};
  const missing = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    const field = fields.find((f) => String(f.id).toLowerCase() === lower)
      ?? fields.find((f) => String(f.name).trim().toLowerCase() === lower)
      ?? fields.find((f) => (f.clauseNames ?? []).some((c) => String(c).trim().toLowerCase() === lower));
    if (field) ids[lower] = field.id;
    else missing.push(name);
  }
  return { ids, missing };
}

/**
 * A Jira field value as one line of text. People give their display name, options their value,
 * versions, components and sprints their name, a parent its key. Lists are joined with ", ".
 * Rich text (Description and the like) and anything else that isn't one line give ''.
 */
export function fieldText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(fieldText).filter(Boolean).join(', ');
  if (typeof value !== 'object' || value.type === 'doc') return '';
  if (typeof value.displayName === 'string') return value.displayName;
  if (typeof value.value === 'string') {
    const child = fieldText(value.child);
    return child ? `${value.value} - ${child}` : value.value;
  }
  if (typeof value.name === 'string') return value.name;
  if (typeof value.key === 'string') return value.key;
  return '';
}

/** Raw field values by field ID, turned into text by placeholder name: { lowercase name: text }. */
export function fieldValues(raw, ids) {
  return Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, fieldText(raw?.[id])]));
}

/** Whether a missing summary shows in the copy: some placeholder names it with no quoted text to fall back on. */
export function usesSummary(template) {
  return [...String(template ?? '').matchAll(PLACEHOLDER)].some((m) => {
    const { choices } = parsePlaceholder(m[1]);
    return choices.some((c) => c.name?.toLowerCase() === 'summary') && !choices.some((c) => c.text);
  });
}

// Marks where an empty value went, until dropEmpty() tidies around it.
const EMPTY = '\u0000';

/**
 * Fills in the values it has. Names are matched without regard to case. Of several choices the first
 * with a value wins; a name without a value, known or not, passes to the next. A placeholder whose
 * names are all unknown stays as typed; one whose choices are all empty leaves EMPTY.
 * A limit cuts the value before Markdown escaping, so a cut never splits an escape. {url} is never cut.
 */
function substitute(template, values, markdown) {
  return template.replace(PLACEHOLDER, (match, inside) => {
    const { choices, max } = parsePlaceholder(inside);
    let known = false;
    let value = '';
    let name = null;
    for (const choice of choices) {
      if (choice.text !== undefined) {
        known = true;
        value = choice.text;
        name = null;
      } else {
        const lower = choice.name.toLowerCase();
        if (!Object.hasOwn(values, lower)) continue;
        known = true;
        value = String(values[lower] ?? '').replaceAll(EMPTY, '');
        name = lower;
      }
      if (value) break;
    }
    if (!known) return match;
    if (name !== 'url') value = cutText(value, max);
    if (!value) return EMPTY;
    return markdown && name !== 'url' ? escapeMarkdown(value) : value;
  });
}

/**
 * Removes the marks of empty values and what they leave behind:
 *   the separator after one       "({assignee}, dev {Developer})"  gives "(dev Marco)"
 *   else the separator before it  "{key} - {summary}"              gives "PAY-1"
 *   brackets left empty           "{key} ({assignee})"             gives "PAY-1"
 * A "[]" right before "(" is a Markdown link and stays.
 */
function dropEmpty(text) {
  if (!text.includes(EMPTY)) return text;
  return text
    .replace(/\u0000+\s*[-:|,]\s*(?=\S)/g, EMPTY)
    .replace(/\s*[-:|,]\s*\u0000+(?=\s*(?:[\])]|$))/g, '')
    .replace(/\s*\(\s*\u0000+\s*\)/g, '')
    .replace(/\s*\[\s*\u0000+\s*\](?!\()/g, '')
    .replace(/(\s?)\u0000+(\s?)/g, (m, before, after) => before || after);
}

const DANGLING_SEPARATOR = /\s*[-:|,]\s*$/;
const LEADING_SEPARATOR = /^\s*[-:|,]\s*/;

/**
 * Replaces {placeholders} with ticket values. Unknown placeholders stay as typed.
 * With markdown: true, every value except the URL gets its brackets escaped.
 * An empty value takes a separator next to it, and brackets left empty, along (see dropEmpty),
 * so "{key} - {summary}" gives "PAY-1" instead of "PAY-1 -".
 */
export function fillTemplate(template, values, { markdown = false } = {}) {
  return dropEmpty(substitute(template, values, markdown)).trim();
}

// The text of a [text](url) part may hold placeholders with brackets of their own, like {cf[10213]}.
const LINK_PART = /\[((?:\{[^{}\n]*\}|[^\]])*)\]\(([^)\s]*)\)/g;

/**
 * Splits a link template into plain text and Markdown-style [text](url) parts, still unfilled:
 * "[{key}]({url}) - {summary}" gives [{ text: '{key}', url: '{url}' }, { text: ' - {summary}' }].
 * A template without a [text](url) part is one link to the ticket, as it was before 1.4:
 * "{key} - {summary}" gives [{ text: '{key} - {summary}', url: '{url}' }]. Square brackets
 * without "(url)" right after them are ordinary characters.
 */
export function linkParts(template) {
  const parts = [];
  let pos = 0;
  for (const m of template.matchAll(LINK_PART)) {
    if (m.index > pos) parts.push({ text: template.slice(pos, m.index) });
    parts.push({ text: m[1], url: m[2] });
    pos = m.index + m[0].length;
  }
  if (!parts.length) return [{ text: template, url: '{url}' }];
  if (pos < template.length) parts.push({ text: template.slice(pos) });
  return parts;
}

/**
 * Fills a link template into pieces of visible text, some with a link: [{ text, href? }].
 * The template is split before the values go in, so brackets in a summary never make a link.
 * A part whose address doesn't start with https:// is plain text.
 * Empty values are tidied up as in fillTemplate(). A link whose text was only empty values goes,
 * and so do separators left at either end. If no link remains, the whole text links to the ticket.
 */
export function fillLinkParts(template, values) {
  let anyEmpty = false;
  let pieces = linkParts(template).map((part) => {
    const filled = substitute(part.text, values, false);
    const emptied = filled.includes(EMPTY);
    anyEmpty ||= emptied;
    const text = dropEmpty(filled);
    if (part.url === undefined) return { text };
    const href = dropEmpty(substitute(part.url, values, false)).trim();
    if (!/^https:\/\//i.test(href)) return { text };
    if (!text.trim()) return emptied ? { text: '' } : { text: href, href };
    return { text, href };
  });
  if (anyEmpty) {
    while (pieces.length && !pieces.at(-1).href) {
      const text = pieces.at(-1).text.replace(DANGLING_SEPARATOR, '');
      if (text.trim()) {
        pieces.at(-1).text = text;
        break;
      }
      pieces.pop();
    }
    while (pieces.length && !pieces[0].href) {
      const text = pieces[0].text.replace(LEADING_SEPARATOR, '');
      if (text.trim()) {
        pieces[0].text = text;
        break;
      }
      pieces.shift();
    }
  }
  pieces = pieces.filter((p) => p.text);
  if (pieces.length) {
    pieces[0] = { ...pieces[0], text: pieces[0].text.trimStart() };
    pieces[pieces.length - 1] = { ...pieces.at(-1), text: pieces.at(-1).text.trimEnd() };
    pieces = pieces.filter((p) => p.text);
  }
  if (!pieces.some((p) => p.href)) {
    return [{ text: pieces.map((p) => p.text).join('') || values.key, href: values.url }];
  }
  return pieces;
}

/**
 * The values a template can use. ticket.extra holds Jira fields as fieldValues() gives them;
 * the built-in placeholders win over a field with the same name.
 */
export function ticketValues(ticket, origin) {
  return {
    ...ticket.extra,
    key: ticket.key,
    summary: ticket.summary ?? '',
    url: issueUrl(origin, ticket.key),
    type: ticket.type ?? '',
    status: ticket.status ?? '',
    project: ticket.project ?? '',
  };
}

/** Formats as stored, made safe to use: known kinds and list styles, unique ids, at most FORMAT_MAX. */
export function normalizeFormats(list) {
  if (!Array.isArray(list)) return DEFAULT_FORMATS.map((f) => ({ ...f }));
  const seen = new Set();
  const formats = list.filter((f) => f && typeof f === 'object').slice(0, FORMAT_MAX).map((f, i) => {
    const kind = FORMAT_KINDS.includes(f.kind) ? f.kind : 'plain';
    let id = typeof f.id === 'string' && /^[\w-]{1,40}$/.test(f.id) ? f.id : `f${i + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    return {
      id,
      name: String(f.name ?? '').trim() || `Format ${i + 1}`,
      kind,
      template: String(f.template ?? ''),
      plain: String(f.plain ?? ''),
      list: LIST_STYLES.includes(f.list) ? f.list : (kind === 'plain' ? 'lines' : 'bullets'),
    };
  });
  return formats.length ? formats : DEFAULT_FORMATS.map((f) => ({ ...f }));
}

/** The formats a 1.4 profile had: its link, Markdown and URL templates, plus the new Key format. */
export function formatsFromLegacy(stored = {}) {
  const pick = (name, fallback) => (typeof stored[name] === 'string' ? stored[name] : fallback);
  const [link, markdown, url, key] = DEFAULT_FORMATS;
  return normalizeFormats([
    { ...link, template: pick('linkText', link.template), plain: pick('plainText', link.plain) },
    { ...markdown, template: pick('markdown', markdown.template) },
    { ...url, template: pick('url', url.template) },
    { ...key },
  ]);
}

/** Settings from what storage holds, with defaults for the rest and formats always set. */
export function settingsFrom(stored = {}) {
  const settings = { ...DEFAULT_SETTINGS };
  for (const name of Object.keys(DEFAULT_SETTINGS)) {
    if (name !== 'formats' && stored[name] !== undefined) settings[name] = stored[name];
  }
  settings.formats = Array.isArray(stored.formats) ? normalizeFormats(stored.formats) : formatsFromLegacy(stored);
  return settings;
}

/** The format with this id, else the first one. */
export function findFormat(formats, id) {
  return formats.find((f) => f.id === id) ?? formats[0] ?? DEFAULT_FORMATS[0];
}

/**
 * What goes on the clipboard for one ticket in one format.
 * A rich format gives text/html with one or more links plus the plain-text version; the others
 * give text/plain only. Returns { html?, text, preview, pieces?, usesSummary }: preview is the
 * line the notice shows, pieces the rich text as [{ text, href? }] for drawing it without HTML.
 */
export function buildFormatClipboard(format, values) {
  const f = format ?? DEFAULT_FORMATS[0];
  if (f.kind !== 'rich') {
    const text = fillTemplate(f.template, values, { markdown: f.kind === 'markdown' }) || values.url;
    return { text, preview: text, usesSummary: usesSummary(f.template) };
  }
  const linkTemplate = f.template.trim() ? f.template : '{key}';
  const plainTemplate = f.plain.trim() ? f.plain : '{url}';
  const pieces = fillLinkParts(linkTemplate, values);
  const text = fillTemplate(plainTemplate, values) || values.url;
  return {
    html: pieces.map((p) => (p.href ? `<a href="${escapeHtml(p.href)}">${escapeHtml(p.text)}</a>` : escapeHtml(p.text))).join(''),
    text,
    preview: pieces.map((p) => p.text).join(''),
    pieces,
    usesSummary: usesSummary(linkTemplate) || usesSummary(plainTemplate),
  };
}

/**
 * "https://your-team.atlassian.net" from the jiraSite setting, which may be a bare host or a URL.
 * Null when the setting is empty or isn't a Jira Cloud site, the only kind the extension may read.
 */
export function siteOrigin(jiraSite) {
  const raw = String(jiraSite ?? '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
    return isJiraCloudHost(url.hostname) ? `https://${url.hostname}` : null;
  } catch {
    return null;
  }
}

export function isJiraCloudHost(hostname) {
  return /^[a-z0-9-]+\.atlassian\.net$/i.test(String(hostname ?? ''));
}

// ---------- Branch names ----------

/** Lowercase, no accents, one dash between words, ends on a whole word within `max` characters. */
export function slugify(text, max = BRANCH_SLUG_MAX) {
  const base = String(text ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length <= max) return base;
  const cut = base.slice(0, max + 1);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 0 ? cut.slice(0, lastDash) : base.slice(0, max)).replace(/-+$/, '');
}

/** "feature/", "/fix", " hotfix " all become "feature", "fix", "hotfix". Characters git refuses are dropped. */
export function cleanPrefix(prefix) {
  return String(prefix ?? '').trim().replace(/[^A-Za-z0-9._/-]+/g, '-').replace(/^[/.-]+|[/.-]+$/g, '');
}

/**
 * Parses the branchRules setting: one "Issue type = prefix" per line. Blank lines and lines
 * starting with # are skipped. Returns { rules: [{ type, prefix }], errors: [line numbers] }.
 */
export function parseBranchRules(text) {
  const rules = [];
  const errors = [];
  String(text ?? '').split('\n').forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eq = trimmed.indexOf('=');
    const type = eq > 0 ? trimmed.slice(0, eq).trim() : '';
    if (!type) {
      errors.push(i + 1);
      return;
    }
    rules.push({ type, prefix: cleanPrefix(trimmed.slice(eq + 1)) });
  });
  return { rules, errors };
}

/** The prefix for an issue type: its rule if there is one (case-insensitive), else the default prefix. */
export function branchPrefix(issueType, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const type = String(issueType ?? '').trim().toLowerCase();
  const rule = parseBranchRules(s.branchRules).rules.find((r) => r.type.toLowerCase() === type);
  return rule ? rule.prefix : cleanPrefix(s.branchDefaultPrefix);
}

/** Every configured prefix, the issue type's own first, without duplicates. For the menu's choices. */
export function branchPrefixChoices(issueType, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const all = [
    branchPrefix(issueType, s),
    cleanPrefix(s.branchDefaultPrefix),
    ...parseBranchRules(s.branchRules).rules.map((r) => r.prefix),
  ];
  return [...new Set(all)];
}

/**
 * The branch name from the template, "{prefix}/{key}-{summary}" by default.
 * {summary} and {type} become lowercase slugs that end on a whole word within 40 characters, or within
 * the limit the template gives, like {summary:20}. {prefix} and {key} are never cut.
 * A separator left next to an empty value is dropped, so an empty prefix gives "KEY-slug", not
 * "/KEY-slug". Falls back to the key.
 */
export function branchName(prefix, key, summary, { template, type } = {}) {
  const values = {
    prefix: () => cleanPrefix(prefix),
    key: () => key,
    summary: (max) => slugify(summary, max),
    type: (max) => slugify(type, max),
  };
  const tpl = String(template ?? '').trim() || DEFAULT_SETTINGS.branchTemplate;
  const filled = tpl.replace(BRANCH_PLACEHOLDER, (match, name, limit) => (
    Object.hasOwn(values, name) ? values[name](limit ? Number(limit) : undefined) : match));
  return cleanBranchName(filled) || key;
}

/**
 * Makes text a branch name git accepts. Characters it refuses (spaces, ~ ^ : ? * [ \ @ { })
 * become dashes, "//", ".." and separators next to a slash collapse, and no part ends in ".lock".
 */
export function cleanBranchName(name) {
  return String(name ?? '')
    .replace(/[^A-Za-z0-9._/-]+/g, '-')
    .replace(/[-_.]*\/[-_./]*/g, '/')
    .replace(/[-_.]{2,}/g, (run) => run[0])
    .replace(/\.lock(?=\/|$)/g, '-lock')
    .replace(/^[-_./]+|[-_./]+$/g, '');
}

export function gitSwitch(name, isNew) {
  return `git switch ${isNew ? '-c ' : ''}${name}`;
}

// ---------- Keys, searches, lists ----------

/** Ticket keys in free text, in order, without duplicates. Case-sensitive so "utf-8" doesn't count. */
export function keysInText(text) {
  return [...new Set(String(text ?? '').match(/\b[A-Z][A-Z0-9_]+-\d+\b/g) ?? [])];
}

/** The search on a Jira page: { jql } or { filterId }, or null when the URL holds neither. */
export function extractSearch(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const jql = url.searchParams.get('jql')?.trim();
  if (jql) return { jql };
  const filter = url.searchParams.get('filter');
  if (filter && /^-?\d+$/.test(filter)) return { filterId: filter };
  return null;
}

function jqlString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function searchUrl(origin, jql) {
  return `${origin}/issues/?jql=${encodeURIComponent(jql)}`;
}

export function textSearchJql(text) {
  return `text ~ ${jqlString(text.trim())} ORDER BY updated DESC`;
}

export function keysJql(keys) {
  return `key in (${keys.join(', ')})`;
}

/**
 * Clipboard content for a list of tickets in one format, joined the way the format's list setting says.
 *   bullets  rich: a bulleted list, with one ticket per line as plain text; others: "- " lines
 *   lines    one ticket per line (rich: line breaks)
 *   comma    "PAY-1, PAY-2"
 */
export function buildFormatListClipboard(format, issues, origin) {
  const f = format ?? DEFAULT_FORMATS[0];
  const clips = issues.map((issue) => buildFormatClipboard(f, ticketValues(issue, origin)));
  const style = LIST_STYLES.includes(f.list) ? f.list : 'lines';
  const text = style === 'comma' ? clips.map((c) => c.text).join(', ')
    : style === 'bullets' && f.kind !== 'rich' ? clips.map((c) => `- ${c.text}`).join('\n')
      : clips.map((c) => c.text).join('\n');
  if (f.kind !== 'rich') return { text };
  const html = style === 'bullets' ? `<ul>${clips.map((c) => `<li>${c.html}</li>`).join('')}</ul>`
    : clips.map((c) => c.html).join(style === 'comma' ? ', ' : '<br>');
  return { html, text };
}

// ---------- Boards ----------

// Filters above a board that Ticket Kit doesn't turn into JQL. The notice names them.
const BOARD_FILTERS_NOT_APPLIED = {
  text: 'the search box',
  label: 'labels',
  issueType: 'issue types',
  epic: 'epics',
  version: 'versions',
  component: 'components',
};

/**
 * The board a Jira URL shows, or null. Backlog, timeline and other board views don't count.
 *   /jira/software/c/projects/PAY/boards/19   company-managed
 *   /jira/software/projects/PAY/boards/3      team-managed
 *   /secure/RapidBoard.jspa?rapidView=19      older links
 * Returns { boardId, quickFilters, filterJql, assignees, assigneeJql, ignored }: the quick filters
 * and people switched on above the board, the JQL for those people, and the names of filters not
 * applied. filterJql is the JQL the board's Filter button writes into the address as ?filter=,
 * for example ?filter=(assignee = 62e8... OR Reviewer = 62e8...).
 */
export function extractBoard(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  let boardId = url.pathname.match(/\/boards\/(\d+)\/?$/)?.[1];
  if (!boardId && /\/RapidBoard\.jspa$/i.test(url.pathname) && !url.searchParams.get('view')) {
    boardId = url.searchParams.get('rapidView');
  }
  if (!boardId || !/^\d+$/.test(boardId)) return null;
  const all = (name) => url.searchParams.getAll(name).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
  const assignees = [...new Set(all('assignee').filter((v) => /^[\w:-]+$/.test(v)))];
  return {
    boardId,
    quickFilters: [...new Set(all('quickFilter').filter((v) => /^\d+$/.test(v)))],
    filterJql: (url.searchParams.get('filter') ?? '').trim(),
    assignees,
    assigneeJql: assigneeJql(assignees),
    ignored: Object.entries(BOARD_FILTERS_NOT_APPLIED).filter(([param]) => all(param).length).map(([, label]) => label),
  };
}

/** "assignee in (...)" for the people picked above a board; "unassigned" means no assignee. */
export function assigneeJql(ids) {
  const people = ids.filter((id) => id !== 'unassigned');
  const parts = [];
  if (people.length) parts.push(`assignee in (${people.map(jqlString).join(', ')})`);
  if (ids.includes('unassigned')) parts.push('assignee is EMPTY');
  return parts.length > 1 ? `(${parts.join(' OR ')})` : (parts[0] ?? '');
}

/** Omnibox descriptions are XML, so &, < and > must be escaped. */
export function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]
  ));
}

// ---------- What's new ----------

/**
 * The notes the menu shows after an update, newest first. Someone updating sees the newest note
 * released after the version they had, so it should cover what changed since the one before it
 * that reached the store. Text in backticks shows as code. The link opens Options, or the browser's
 * extension shortcuts page when action is 'shortcuts'.
 */
export const WHATS_NEW = Object.freeze([
  {
    version: '1.7',
    text: 'Open a board column or a search in tabs, up to 20 at once, in one tab group. Pick "Open tickets in tabs" in this menu.',
    link: 'Set a shortcut for it',
    action: 'shortcuts',
  },
  {
    version: '1.6',
    text: 'Copy in your own formats, for tickets, searches and board columns, with any Jira field like `{assignee|Developer}`.',
    link: 'Set them up in Options',
  },
]);

/** How many times the menu shows a note before it hides it by itself. */
export const WHATS_NEW_SHOWS = 5;

/** Compares "1.6", "1.6.0", "1.10.2" by number: negative, zero or positive. Missing parts count as 0. */
export function compareVersions(a, b) {
  const pa = String(a ?? '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b ?? '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The note for someone updating from previousVersion, or null: a fix release like 1.6.1 brings none. */
export function whatsNewAfter(previousVersion, notes = WHATS_NEW) {
  if (!previousVersion) return null;
  return notes.find((note) => compareVersions(note.version, previousVersion) > 0) ?? null;
}

/** The note to show, from what storage keeps ({ version, shown, dismissed }), or null. */
export function pendingNews(state, notes = WHATS_NEW) {
  if (!state || state.dismissed || (state.shown ?? 0) >= WHATS_NEW_SHOWS) return null;
  return notes.find((note) => note.version === state.version) ?? null;
}

/** The stored state after the menu showed the note ('seen') or the user closed it ('dismiss'). */
export function nextNewsState(state, op) {
  if (!state) return state;
  if (op === 'dismiss') return { ...state, dismissed: true };
  if (op === 'seen') return { ...state, shown: (state.shown ?? 0) + 1 };
  return state;
}
