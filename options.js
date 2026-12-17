import {
  BRANCH_PLACEHOLDERS, DEFAULT_FORMATS, DEFAULT_SETTINGS, FORMAT_COMMANDS, FORMAT_MAX, LEGACY_FORMAT_KEYS, PLACEHOLDERS,
  branchName, branchPrefix, buildFormatClipboard, buildFormatListClipboard, fieldPlaceholders, formatFields, linkParts,
  normalizeFormats, parseBranchRules, settingsFrom, siteOrigin, ticketValues, unknownPlaceholders,
} from './lib/format.js';

// Made-up tickets. The first summary has the characters that need escaping.
const ORIGIN = 'https://your-team.atlassian.net';
// Standard Jira fields shown as examples. Their IDs work whatever language Jira is in.
const FIELD_EXAMPLES = ['assignee', 'reporter', 'priority', 'labels', 'fixVersions', 'duedate', 'parent'];
const SAMPLE_TICKET = {
  key: 'PAY-1284',
  summary: 'Refund export skips orders with "&" in the [customer] name',
  type: 'Bug',
  status: 'In Progress',
  project: 'Payments',
  extra: {
    assignee: 'Anna Keller',
    reporter: 'Marco Bianchi',
    priority: 'High',
    labels: 'refunds, csv',
    fixversions: '2026.12',
    duedate: '2026-12-23',
    parent: 'PAY-1200',
  },
};
// The last ticket has no assignee, so the previews show how an empty field is tidied away.
const SAMPLE_LIST = [
  SAMPLE_TICKET,
  {
    key: 'PAY-1290', summary: 'Export button stays disabled after a refund', type: 'Bug', status: 'In Progress', project: 'Payments',
    extra: { ...SAMPLE_TICKET.extra, assignee: 'Luca Moretti', priority: 'Medium' },
  },
  {
    key: 'PAY-1302', summary: 'Add the refund reason to the CSV', type: 'Story', status: 'In Progress', project: 'Payments',
    extra: { ...SAMPLE_TICKET.extra, assignee: '', priority: 'Low', labels: 'csv' },
  },
];
const SAMPLE = ticketValues(SAMPLE_TICKET, ORIGIN);
const BRANCH_SAMPLE = { prefix: 'bugfix', key: 'PAY-1284', summary: 'refund-export-skips-orders-with-an', type: 'bug' };
const BRANCH_SUMMARY = 'Refund export skips orders with an ampersand';

const KINDS = [['rich', 'Rich link'], ['markdown', 'Markdown'], ['plain', 'Plain text']];
const LISTS = [['bullets', 'Bulleted list'], ['lines', 'One per line'], ['comma', 'Comma-separated']];
const FIELDS = Object.keys(DEFAULT_SETTINGS).filter((id) => id !== 'formats');
const $ = (id) => document.getElementById(id);
let formats = [];
let commands = [];
let removed = null;          // { format, index } of the last removed format, for Undo
let lastTemplateField = null;
let saveTimer;

init();

async function init() {
  const settings = settingsFrom(await chrome.storage.sync.get(null));
  for (const id of FIELDS) {
    const input = $(id);
    input.value = settings[id];
    input.addEventListener('input', () => { render(); scheduleSave(); });
  }
  formats = settings.formats;

  for (const name of PLACEHOLDERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `{${name}}`;
    button.addEventListener('click', () => insert(`{${name}}`, lastTemplateField ?? document.querySelector('.format .tpl')));
    const value = document.createElement('span');
    value.textContent = SAMPLE[name];
    $('placeholders').append(button, value);
  }
  for (const name of FIELD_EXAMPLES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `{${name}}`;
    button.addEventListener('click', () => insert(`{${name}}`, lastTemplateField ?? document.querySelector('.format .tpl')));
    const value = document.createElement('span');
    value.textContent = SAMPLE_TICKET.extra[name.toLowerCase()];
    $('field-placeholders').append(button, value);
  }
  for (const name of BRANCH_PLACEHOLDERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `{${name}}`;
    button.addEventListener('click', () => insert(`{${name}}`, $('branchTemplate')));
    const value = document.createElement('span');
    value.textContent = BRANCH_SAMPLE[name];
    $('branch-placeholders').append(button, value);
  }

  $('add-format').addEventListener('click', addFormat);
  $('reset').addEventListener('click', async () => {
    for (const id of FIELDS) $(id).value = DEFAULT_SETTINGS[id];
    formats = DEFAULT_FORMATS.map((f) => ({ ...f }));
    removed = null;
    buildFormats();
    render();
    await save();
  });
  $('change-shortcut').addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });
  // Shortcuts change on the browser's own page. Read them again when the user comes back.
  window.addEventListener('focus', async () => {
    await loadCommands();
    showShortcuts();
  });

  await loadCommands();
  buildFormats();
  showShortcuts();
  render();
}

async function loadCommands() {
  commands = await chrome.commands.getAll().catch(() => []);
}

function shortcutOf(name) {
  return commands.find((c) => c.name === name)?.shortcut ?? '';
}

function insert(token, input) {
  if (!input) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.value = input.value.slice(0, start) + token + input.value.slice(end);
  input.focus();
  input.setSelectionRange(start + token.length, start + token.length);
  input.dispatchEvent(new Event('input'));
}

function currentSettings() {
  return { ...Object.fromEntries(FIELDS.map((id) => [id, $(id).value])), formats: normalizeFormats(formats) };
}

// ---------- Formats ----------

function newId() {
  let id;
  do id = `f${Math.random().toString(36).slice(2, 8)}`; while (formats.some((f) => f.id === id));
  return id;
}

function addFormat() {
  if (formats.length >= FORMAT_MAX) return;
  formats.push({ id: newId(), name: `Format ${formats.length + 1}`, kind: 'plain', template: '{key} {summary}', plain: '', list: 'lines' });
  removed = null;
  buildFormats();
  const names = document.querySelectorAll('.format-name');
  names[names.length - 1]?.select();
  names[names.length - 1]?.focus();
  scheduleSave();
}

function moveFormat(index, by) {
  const to = index + by;
  if (to < 0 || to >= formats.length) return;
  [formats[index], formats[to]] = [formats[to], formats[index]];
  removed = null;
  buildFormats();
  document.querySelectorAll('.format')[to]?.querySelector(by < 0 ? '.up' : '.down')?.focus();
  scheduleSave();
}

function removeFormat(index) {
  if (formats.length <= 1) return;
  removed = { format: formats[index], index };
  formats.splice(index, 1);
  buildFormats();
  scheduleSave();
}

function undoRemove() {
  if (!removed || formats.length >= FORMAT_MAX) return;
  formats.splice(Math.min(removed.index, formats.length), 0, removed.format);
  removed = null;
  buildFormats();
  scheduleSave();
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

function options(select, choices, value) {
  for (const [v, label] of choices) select.append(el('option', { value: v, text: label }));
  select.value = value;
  return select;
}

/** Draws every format again. Used when formats are added, removed or moved. */
function buildFormats() {
  $('formats').replaceChildren(...formats.map(formatCard));
  $('add-format').disabled = formats.length >= FORMAT_MAX;
  const msg = $('add-format-msg');
  msg.textContent = '';
  if (removed) {
    const undo = el('button', { type: 'button', class: 'link-btn', text: 'Undo' });
    undo.addEventListener('click', undoRemove);
    msg.append(`Removed ${removed.format.name}. `, undo);
  } else if (formats.length >= FORMAT_MAX) {
    msg.textContent = `${FORMAT_MAX} formats is the most Ticket Kit keeps.`;
  }
  showShortcuts();
}

function formatCard(f, i) {
  const n = i + 1;
  const name = el('input', { type: 'text', class: 'format-name', value: f.name, spellcheck: false, autocomplete: 'off', 'aria-label': `Name of format ${n}` });
  const kind = options(el('select', { 'aria-label': `Kind of format ${n}` }), KINDS, f.kind);
  const up = el('button', { type: 'button', class: 'icon-btn up', text: '↑', title: 'Move up', 'aria-label': `Move format ${n} up`, disabled: i === 0 });
  const down = el('button', { type: 'button', class: 'icon-btn down', text: '↓', title: 'Move down', 'aria-label': `Move format ${n} down`, disabled: i === formats.length - 1 });
  const remove = el('button', { type: 'button', class: 'icon-btn', text: '×', title: 'Remove', 'aria-label': `Remove format ${n}`, disabled: formats.length <= 1 });
  const shortcut = el('span', { class: 'format-shortcut' });

  const tplId = `tpl-${f.id}`;
  const plainId = `plain-${f.id}`;
  const tplLabel = el('label', { htmlFor: tplId });
  const tpl = el('input', { type: 'text', id: tplId, class: 'tpl', value: f.template, spellcheck: false, autocomplete: 'off' });
  const tplMsg = el('p', { class: 'msg' });
  const plainField = el('div', { class: 'sub-field' }, [
    el('label', { htmlFor: plainId, text: 'Plain-text version' }),
  ]);
  const plain = el('input', { type: 'text', id: plainId, class: 'tpl', value: f.plain, spellcheck: false, autocomplete: 'off' });
  const plainMsg = el('p', { class: 'msg' });
  plainField.append(plain, el('p', { class: 'help', text: 'Pasted where only plain text is accepted, such as a commit dialog or a terminal.' }), plainMsg);
  const list = options(el('select', { 'aria-label': `Format ${n} in a list` }), LISTS, f.list);
  const help = el('p', { class: 'help' });
  const one = el('div', { class: 'out' });
  const many = el('div', { class: 'out' });

  const card = el('div', { class: 'format' }, [
    el('div', { class: 'format-head' }, [el('span', { class: 'num', text: String(n) }), name, kind, shortcut,
      el('span', { class: 'format-tools' }, [up, down, remove])]),
    el('div', { class: 'sub-field' }, [tplLabel, tpl, help, tplMsg]),
    plainField,
    el('div', { class: 'list-row' }, [el('span', { class: 'lbl', text: 'In a list' }), list]),
    el('div', { class: 'previews' }, [
      el('div', {}, [el('span', { class: 'lbl', text: 'One ticket' }), one]),
      el('div', {}, [el('span', { class: 'lbl', text: 'A search or board column' }), many]),
    ]),
  ]);
  card.refs = { f, tplLabel, tpl, tplMsg, plainField, plain, plainMsg, help, one, many, shortcut };

  name.addEventListener('input', () => { f.name = name.value; showShortcuts(); scheduleSave(); });
  kind.addEventListener('change', () => { f.kind = kind.value; updateCard(card); scheduleSave(); });
  list.addEventListener('change', () => { f.list = list.value; updateCard(card); scheduleSave(); });
  for (const [input, key] of [[tpl, 'template'], [plain, 'plain']]) {
    input.addEventListener('input', () => { f[key] = input.value; updateCard(card); scheduleSave(); });
    input.addEventListener('focus', () => { lastTemplateField = input; });
  }
  up.addEventListener('click', () => moveFormat(i, -1));
  down.addEventListener('click', () => moveFormat(i, 1));
  remove.addEventListener('click', () => removeFormat(i));
  updateCard(card);
  return card;
}

/** Rich text as nodes: plain pieces as text, linked pieces as links. */
function richNodes(pieces) {
  return pieces.map((piece) => (piece.href
    ? el('a', { href: piece.href, target: '_blank', rel: 'noopener', text: piece.text })
    : piece.text));
}

function updateCard(card) {
  const { f, tplLabel, tpl, tplMsg, plainField, plain, plainMsg, help, one, many } = card.refs;
  const rich = f.kind === 'rich';
  tplLabel.textContent = rich ? 'Link text' : 'Template';
  plainField.hidden = !rich;
  help.textContent = {
    rich: 'Rich editors like Teams, Outlook and Confluence show this text, and all of it links to the ticket. To make only part of it clickable, write that part as [text]({url}), like [{key}]({url}) - {summary}.',
    markdown: 'Brackets in the values are escaped, the URL is left as is.',
    plain: 'Copied exactly as filled in.',
  }[f.kind];

  // Fields the sample tickets don't have show their own name, so {Developer} previews as "Developer".
  const samples = SAMPLE_LIST.map((t) => withSampleFields(t, f));
  const clip = buildFormatClipboard(f, ticketValues(samples[0], ORIGIN));
  one.className = `out${rich ? ' out-rich' : ''}`;
  many.className = one.className;
  if (rich) {
    one.replaceChildren(...richNodes(clip.pieces));
    const items = samples.map((t) => richNodes(buildFormatClipboard(f, ticketValues(t, ORIGIN)).pieces));
    if (f.list === 'bullets') many.replaceChildren(el('ul', {}, items.map((nodes) => el('li', {}, nodes))));
    else many.replaceChildren(...items.flatMap((nodes, j) => (j ? [f.list === 'comma' ? ', ' : el('br'), ...nodes] : nodes)));
  } else {
    one.textContent = clip.text;
    many.textContent = buildFormatListClipboard(f, samples, ORIGIN).text;
  }

  setMessage(tpl, tplMsg, templateMessage(f.template, rich ? 'link' : f.kind));
  setMessage(plain, plainMsg, rich ? templateMessage(f.plain, 'plainText') : null);
}

/** A sample ticket with a value for every Jira field the format names. */
function withSampleFields(ticket, format) {
  const extra = { ...ticket.extra };
  for (const name of formatFields(format)) {
    if (!Object.hasOwn(extra, name.toLowerCase())) extra[name.toLowerCase()] = name;
  }
  return { ...ticket, extra };
}

function templateMessage(value, role) {
  if (role === 'link' && linkParts(value).some((p) => p.url !== undefined && !/^https:\/\//i.test(p.url.replaceAll('{url}', SAMPLE.url)))) {
    return ['warn', 'A [text](address) part whose address does not start with https:// is copied as plain text.'];
  }
  if (!value.trim()) {
    return ['warn', {
      link: 'Empty. The link text falls back to {key}.',
      plainText: 'Empty. Plain-text targets get the URL instead.',
      markdown: 'Empty. This format copies the URL instead.',
      plain: 'Empty. This format copies the URL instead.',
    }[role]];
  }
  const fields = fieldPlaceholders(value);
  if (fields.length) {
    return ['info', `Read from Jira when you copy: ${fields.map((n) => `{${n}}`).join(', ')}. A name Jira doesn't have is copied as typed.`];
  }
  return null;
}

function setMessage(input, msg, result) {
  input.setAttribute('aria-invalid', String(result?.[0] === 'err'));
  msg.dataset.kind = result?.[0] ?? '';
  msg.textContent = result?.[1] ?? '';
}

// ---------- Branch names and the Jira site ----------

function render() {
  const settings = currentSettings();

  // Branch names: one example per rule, then one for a type without a rule.
  const { rules, errors } = parseBranchRules(settings.branchRules);
  const examples = [...rules.map((r) => r.type), 'Story'].filter((t, i, all) => all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);
  const width = Math.max(...examples.map((t) => t.length)) + 1;
  $('branch-out').textContent = examples
    .map((type) => `${`${type}:`.padEnd(width + 1)}${branchName(branchPrefix(type, settings), SAMPLE_TICKET.key, BRANCH_SUMMARY,
      { template: settings.branchTemplate, type })}`)
    .join('\n');
  const branchTemplate = settings.branchTemplate;
  const unknownBranch = unknownPlaceholders(branchTemplate, BRANCH_PLACEHOLDERS);
  const branchMsg = $('branchTemplate-msg');
  $('branchTemplate').setAttribute('aria-invalid', String(unknownBranch.length > 0));
  if (unknownBranch.length) {
    branchMsg.dataset.kind = 'err';
    branchMsg.textContent = `Unknown placeholder ${unknownBranch.map((n) => `{${n}}`).join(', ')}. Use {prefix}, {key}, {summary} or {type}.`;
  } else if (!branchTemplate.trim()) {
    branchMsg.dataset.kind = 'warn';
    branchMsg.textContent = `Empty. Branch names use ${DEFAULT_SETTINGS.branchTemplate}.`;
  } else if (!/\{key(?::\d+)?\}/.test(branchTemplate)) {
    branchMsg.dataset.kind = 'warn';
    branchMsg.textContent = 'No {key}. Jira links a branch to its ticket only when the key is in the name.';
  } else {
    branchMsg.textContent = '';
  }
  $('branchRules-msg').dataset.kind = 'err';
  $('branchRules-msg').textContent = errors.length
    ? `Line ${errors.join(', ')} ${errors.length === 1 ? 'is' : 'are'} ignored. Write each rule as "Issue type = prefix".`
    : '';
  $('branchRules').setAttribute('aria-invalid', String(errors.length > 0));

  const site = settings.jiraSite.trim();
  $('jiraSite-msg').dataset.kind = 'warn';
  $('jiraSite-msg').textContent = !site
    ? 'Not set yet.'
    : siteOrigin(site) ? '' : 'Enter a Jira Cloud address like your-team.atlassian.net. Ticket Kit can only read atlassian.net sites.';
  $('jiraSite').setAttribute('aria-invalid', String(Boolean(site) && !siteOrigin(site)));
}

function scheduleSave() {
  clearTimeout(saveTimer);
  setStatus('');
  saveTimer = setTimeout(save, 300);
}

async function save() {
  clearTimeout(saveTimer);
  try {
    await chrome.storage.sync.set(currentSettings());
    await chrome.storage.sync.remove(LEGACY_FORMAT_KEYS);
    setStatus('Saved', 'ok');
  } catch (err) {
    setStatus(`Not saved: ${err.message}`, 'err');
  }
}

function setStatus(text, kind) {
  $('status').textContent = text;
  if (kind) $('status').dataset.kind = kind;
}

/** The Shortcuts card, the shortcut on each format, and the shortcuts named in the help texts. */
function showShortcuts() {
  const list = $('shortcuts');
  list.textContent = '';
  for (const command of commands) {
    if (command.name === '_execute_action') continue;
    const index = FORMAT_COMMANDS.indexOf(command.name);
    const dt = document.createElement('dt');
    dt.textContent = index < 0 ? command.description
      : `Copy in format ${index + 1} (${formats[index]?.name ?? 'no format yet'})`;
    const dd = document.createElement('dd');
    if (command.shortcut) {
      const kbd = document.createElement('span');
      kbd.className = 'shortcut';
      kbd.textContent = command.shortcut;
      dd.append(kbd);
    } else {
      dd.className = 'none';
      dd.textContent = index > 0 ? `Not set. Try Alt+Shift+${index + 1}` : 'Not set';
    }
    list.append(dt, dd);
  }
  document.querySelectorAll('.format').forEach((card, i) => {
    const name = FORMAT_COMMANDS[i];
    const key = name ? shortcutOf(name) : '';
    card.refs.shortcut.className = `format-shortcut${key ? ' set' : ''}`;
    card.refs.shortcut.textContent = !name ? 'Copy as… menu only' : key || 'Shortcut not set';
  });
  const copyLink = shortcutOf('copy-link');
  $('shortcut-inline').textContent = copyLink ? `the shortcut (${copyLink})` : 'the shortcut';
  const openPr = shortcutOf('open-pr');
  $('pr-shortcut-inline').textContent = openPr ? `the Open pull request shortcut (${openPr})` : 'the Open pull request shortcut';
}
