import {
  FORMAT_COMMANDS, LEGACY_FORMAT_KEYS, LIST_MAX, OPEN_TABS_MAX, branchName, branchPrefix, branchPrefixChoices,
  buildFormatClipboard, buildFormatListClipboard, escapeXml, extractBoard, extractKey, extractSearch, fieldValues,
  findFormat, formatFields, formatsFromLegacy, gitSwitch, isJiraCloudHost, issueUrl, keysInText, keysJql, matchFields,
  nextNewsState, openTabsNotice, pendingNews, searchUrl, settingsFrom, siteOrigin, textSearchJql, ticketValues,
  whatsNewAfter,
} from './lib/format.js';
import {
  mountMenu, pickTickets, readBoard, readDev, readFields, readSelection, readTicket, runSearch, showToast,
} from './lib/inject.js';

const COMMAND = {
  menu: 'open-menu',
  copyAs: 'copy-as',
  branch: 'copy-branch',
  pr: 'open-pr',
  list: 'copy-list',
  tabs: 'open-tabs',
};
const MENU_FORMAT = 'format:';
const MENU_ISSUE_LINK = 'copy-issue-link';
const MENU_SELECTION = 'open-selection';

const BADGE = {
  ok: { text: '✓', color: '#17794a' },
  warn: { text: '!', color: '#a36400' },
  err: { text: '!', color: '#b5382a' },
};
const STATUS_ORDER = { OPEN: 0, MERGED: 1, DECLINED: 2 };
const EXACT_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

// ---------- Entry points ----------

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'update') {
    await migrateSettings();
    // The menu shows what's new after an update that brings a note. A new install starts without one.
    const note = whatsNewAfter(details.previousVersion);
    if (note) await chrome.storage.local.set({ news: { version: note.version, shown: 0, dismissed: false } });
  }
  await rebuildContextMenus();
});

// The toolbar icon's right-click menu lists the formats, so it follows every change in Options.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.formats) rebuildContextMenus();
});

let menusBuilt = Promise.resolve();

function rebuildContextMenus() {
  menusBuilt = menusBuilt.then(buildContextMenus, buildContextMenus);
  return menusBuilt;
}

async function buildContextMenus() {
  const { formats } = await loadSettings();
  await chrome.contextMenus.removeAll();
  // Right-click on the toolbar icon: every format but the first, which a click already copies.
  // Chrome adds its own "Options" entry below these and allows only a few on top.
  const limit = chrome.contextMenus.ACTION_MENU_TOP_LEVEL_LIMIT ?? 6;
  for (const format of formats.slice(1, 1 + limit)) {
    chrome.contextMenus.create({ id: MENU_FORMAT + format.id, title: `Copy as ${format.name}`, contexts: ['action'] });
  }
  // Right-click on a ticket link: board card keys, search result keys, links in Confluence.
  chrome.contextMenus.create({
    id: MENU_ISSUE_LINK,
    title: 'Copy Jira link',
    contexts: ['link'],
    targetUrlPatterns: ['*://*/*browse/*'],
    documentUrlPatterns: ['https://*.atlassian.net/*'],
  });
  // Right-click on selected text anywhere. Chrome passes the selection, so no page access is needed.
  chrome.contextMenus.create({ id: MENU_SELECTION, title: 'Open in Jira: %s', contexts: ['selection'] });
}

chrome.action.onClicked.addListener((tab) => {
  rememberSite(tab);
  copyTicket(tab);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  // A shortcut with scope "Global" arrives without a tab and without activeTab, because Chromium's
  // global command registry has no tab list. Dia seems to need Global scope for extension shortcuts.
  // The atlassian.net host permission is what lets us read this tab's URL and run scripts in it.
  const target = tab ?? await activeTab();
  if (!target) {
    await notify(undefined, 'err');
    return;
  }
  rememberSite(target);
  const formatIndex = FORMAT_COMMANDS.indexOf(command);
  if (command === COMMAND.menu) await openMenu(target);
  else if (formatIndex >= 0) await copyInFormat(target, formatIndex);
  else if (command === COMMAND.copyAs) await openMenu(target, 'formats');
  else if (command === COMMAND.branch) await copyBranch(target);
  else if (command === COMMAND.pr) await openPullRequest(target);
  else if (command === COMMAND.list) await copyResults(target);
  else if (command === COMMAND.tabs) await openResults(target);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  rememberSite(tab);
  const id = String(info.menuItemId);
  if (id.startsWith(MENU_FORMAT)) copyTicket(tab, id.slice(MENU_FORMAT.length));
  else if (id === MENU_ISSUE_LINK) copyTicket(tab, undefined, info.linkUrl);
  else if (id === MENU_SELECTION) openFromSelection(tab, info.selectionText ?? '');
});

// ---------- Copy in a format ----------

/**
 * A format's shortcut: the open ticket, else every ticket of the search, else a column of the
 * board, which the menu asks for.
 */
async function copyInFormat(tab, index) {
  const { formats } = await loadSettings();
  const format = formats[index];
  if (!format) {
    await notify(tab.id, 'err', `There is no format ${index + 1}`,
      `You have ${formats.length} format${formats.length === 1 ? '' : 's'}. Add more in Options.`);
    return;
  }
  const url = tab.url ?? '';
  if (extractKey(url)) await copyTicket(tab, format.id);
  else if (extractSearch(url)) await copyList(tab, format.id);
  else if (extractBoard(url)) await openMenu(tab, 'columns', format.id);
  else await notify(tab.id, 'err', 'No Jira ticket, search or board on this page', 'Open one, then try again.');
}

/** The "Copy results as a list" shortcut: the search in the first format, or a column of the board. */
async function copyResults(tab) {
  const url = tab.url ?? '';
  if (extractSearch(url)) await copyList(tab);
  else if (extractBoard(url)) await openMenu(tab, 'columns', (await loadSettings()).formats[0].id);
  else await notify(tab.id, 'err', 'No Jira search or board on this page', 'Open a search, a saved filter or a board, then try again.');
}

/**
 * Copies the ticket open in the tab, or the ticket a right-clicked link points to, in the format
 * with this id (the first format when there's none). The clipboard is only touched when a key was found.
 */
async function copyTicket(tab, formatId, linkUrl) {
  const source = linkUrl ?? tab.url ?? '';
  const key = extractKey(source);
  if (!key) {
    await notifyNoTicket(tab.id);
    return;
  }

  const origin = new URL(source).origin;
  const settings = await loadSettings();
  const format = findFormat(settings.formats, formatId);
  const fields = await resolveFields(tab.id, origin, [format]);
  const ticket = await runInTab(tab.id, readTicket, [key, origin, !linkUrl, Object.values(fields.ids)]);
  const clip = buildFormatClipboard(format, ticketValues(withFields({ ...ticket, key }, fields), origin));
  if (!await copyOrReport(tab.id, clip)) return;

  if (clip.usesSummary && !ticket?.summary) {
    await notify(tab.id, 'warn', `Copied ${key} without its summary`,
      'Jira did not return it. Reload the page if your session expired.');
    return;
  }
  const first = format.id === settings.formats[0].id;
  const problem = fieldProblem(fields, ticket?.source === 'rest');
  await notify(tab.id, problem ? 'warn' : 'ok', first ? `Copied ${key}` : `Copied ${key} as ${format.name}`,
    problem ?? clip.preview);
}

// ---------- Jira fields in formats ----------

// Each site's field list, read once while the service worker lives.
const fieldLists = new Map();

/**
 * The Jira fields these formats name, found in the site's field list.
 * Returns { ids: { lowercase name: field ID }, missing: [names], failed? }. Makes no request when
 * the formats use only built-in placeholders.
 */
async function resolveFields(tabId, origin, formats) {
  const names = [...new Map(formats.flatMap(formatFields).map((n) => [n.toLowerCase(), n])).values()];
  if (!names.length) return { ids: {}, missing: [] };
  let list = fieldLists.get(origin);
  if (!list) {
    const result = await runInTab(tabId, readFields, [origin]);
    if (!result?.ok) return { ids: {}, missing: names, failed: true };
    list = result.fields;
    fieldLists.set(origin, list);
  }
  return matchFields(names, list);
}

/** The ticket with its Jira fields as text in extra, ready for ticketValues(). */
function withFields(ticket, fields) {
  return { ...ticket, extra: fieldValues(ticket?.raw, fields.ids) };
}

/** What the notice says when fields couldn't be filled in, or null. read: Jira returned the ticket. */
function fieldProblem(fields, read = true) {
  const quote = (names) => names.map((n) => `"${n}"`).join(', ');
  if (fields.failed) return `Jira did not return its field list, so ${quote(fields.missing)} stayed as typed.`;
  if (fields.missing.length) {
    return `Jira has no field named ${quote(fields.missing)}, so ${fields.missing.length === 1 ? 'it' : 'they'} stayed as typed.`;
  }
  if (!read && Object.keys(fields.ids).length) return 'Jira did not return the ticket, so its fields are left out.';
  return null;
}

// ---------- 1. Branch name ----------

/**
 * Copies a branch name. Without a name it builds the default one for the ticket in the tab:
 * prefix from the issue type, then KEY and the summary as a slug.
 * With git: true it copies "git switch -c name" (new) or "git switch name" (existing).
 */
async function copyBranch(tab, { name, git = false, isNew = true } = {}) {
  let branch = name;
  let missingSummary = false;
  if (!branch) {
    const key = extractKey(tab.url ?? '');
    if (!key) {
      await notifyNoTicket(tab.id);
      return;
    }
    const origin = new URL(tab.url).origin;
    const [ticket, settings] = await Promise.all([runInTab(tab.id, readTicket, [key, origin, true]), loadSettings()]);
    branch = branchName(branchPrefix(ticket?.type, settings), key, ticket?.summary,
      { template: settings.branchTemplate, type: ticket?.type });
    missingSummary = !ticket?.summary;
  }
  const text = git ? gitSwitch(branch, isNew) : branch;
  if (!await copyOrReport(tab.id, { text })) return;
  if (missingSummary) {
    await notify(tab.id, 'warn', 'Copied the branch name without a description',
      'Jira did not return the summary or the issue type, so the prefix may be wrong.');
    return;
  }
  await notify(tab.id, 'ok', git ? 'Copied the git command' : 'Copied the branch name', text);
}

async function branchChoices(tab) {
  const key = extractKey(tab.url ?? '');
  if (!key) return { ok: false, error: 'No Jira ticket in this tab.' };
  const origin = new URL(tab.url).origin;
  const [dev, settings] = await Promise.all([runInTab(tab.id, readDev, [origin, key, 'branch']), loadSettings()]);
  // The dev panel call also returns summary and type. If it failed, still offer new branch names.
  const info = dev?.ok ? dev : await runInTab(tab.id, readTicket, [key, origin, true]);
  return {
    ok: true,
    key,
    type: info?.type ?? '',
    // A template without {prefix} gives the same name for every prefix, so drop the repeats.
    fresh: [...new Set(branchPrefixChoices(info?.type, settings).map((p) => (
      branchName(p, key, info?.summary, { template: settings.branchTemplate, type: info?.type }))))],
    existing: dev?.ok ? dev.items : [],
    existingError: dev?.ok ? null : (dev?.error ?? 'Could not read the branches from Jira.'),
  };
}

// ---------- 2. Search results as a list ----------

async function copyList(tab, formatId) {
  const search = extractSearch(tab.url ?? '');
  if (!search) {
    await notify(tab.id, 'err', 'No Jira search on this page', 'Open a search or a saved filter, then try again.');
    return;
  }
  const origin = new URL(tab.url).origin;
  const settings = await loadSettings();
  const format = findFormat(settings.formats, formatId);
  const fields = await resolveFields(tab.id, origin, [format]);
  const result = await runInTab(tab.id, runSearch, [origin, search, LIST_MAX, Object.values(fields.ids)]);
  if (!result?.ok) {
    await notify(tab.id, 'err', 'Could not run this search', result?.error ?? 'The page did not answer. Reload it and try again.');
    return;
  }
  const { issues, more } = result;
  if (!issues.length) {
    await notify(tab.id, 'warn', 'This search has no tickets', 'Nothing was copied.');
    return;
  }
  const clip = buildFormatListClipboard(format, issues.map((i) => withFields(i, fields)), origin);
  if (!await copyOrReport(tab.id, clip)) return;
  const count = more ? `the first ${issues.length} tickets` : `${issues.length} ticket${issues.length === 1 ? '' : 's'}`;
  const problem = fieldProblem(fields);
  await notify(tab.id, problem ? 'warn' : 'ok', `Copied ${count} as ${format.name}`,
    problem ?? `${issues[0].key} - ${issues[0].summary}`);
}

// ---------- 3. Board columns ----------

/** The board in the tab with its columns and tickets, plus the filters that applied and those that didn't. */
async function boardData(tab, fieldIds = []) {
  const board = extractBoard(tab?.url ?? '');
  if (!board) return { ok: false, error: 'No Jira board in this tab.' };
  const result = await runInTab(tab.id, readBoard, [new URL(tab.url).origin, board, LIST_MAX, fieldIds]);
  if (!result?.ok) return { ok: false, error: result?.error ?? 'The page did not answer. Reload it and try again.' };
  const people = board.assignees.length;
  const applied = [...result.applied, ...(people ? [`${people} ${people === 1 ? 'person' : 'people'}`] : [])];
  return { ...result, applied, ignored: board.ignored };
}

/** What the menu's column picker shows: names, counts and the first keys. */
async function boardColumns(tab) {
  const data = await boardData(tab);
  if (!data.ok) return data;
  return {
    ok: true,
    name: data.name,
    sprint: data.sprint,
    applied: data.applied,
    ignored: data.ignored,
    columns: data.columns.map((c) => ({ name: c.name, total: c.total, keys: c.issues.slice(0, 3).map((i) => i.key) })),
  };
}

/** Copies one column of the board, or all of them with column -1, in the format with this id. */
async function copyBoard(tab, formatId, column) {
  const settings = await loadSettings();
  const format = findFormat(settings.formats, formatId);
  const fields = extractBoard(tab?.url ?? '')
    ? await resolveFields(tab.id, new URL(tab.url).origin, [format])
    : { ids: {}, missing: [] };
  const data = await boardData(tab, Object.values(fields.ids));
  if (!data.ok) {
    await notify(tab.id, 'err', 'Could not read this board', data.error);
    return;
  }
  const all = column === -1;
  const picked = all ? null : data.columns[column];
  if (!all && !picked) {
    await notify(tab.id, 'err', 'That column is gone', 'The board changed. Open the menu again.');
    return;
  }
  const where = all ? 'the board' : picked.name;
  const total = all ? data.columns.reduce((n, c) => n + c.total, 0) : picked.total;
  const issues = (all ? data.columns.flatMap((c) => c.issues) : picked.issues).slice(0, LIST_MAX);
  const filters = [
    data.applied.length ? `Filtered by ${data.applied.join(', ')}` : '',
    data.ignored.length ? `Not filtered by ${data.ignored.join(', ')}` : '',
  ].filter(Boolean).join('. ');
  if (!issues.length) {
    await notify(tab.id, 'warn', `No tickets in ${where}`, filters || 'Nothing was copied.');
    return;
  }
  const clip = buildFormatListClipboard(format, issues.map((i) => withFields(i, fields)), new URL(tab.url).origin);
  if (!await copyOrReport(tab.id, clip)) return;
  const count = total > issues.length ? `the first ${issues.length} of ${total} tickets`
    : `${issues.length} ticket${issues.length === 1 ? '' : 's'}`;
  const problem = fieldProblem(fields);
  await notify(tab.id, data.ignored.length || problem ? 'warn' : 'ok', `Copied ${count} from ${where} as ${format.name}`,
    [problem, filters].filter(Boolean).join(' ') || `${issues[0].key} - ${issues[0].summary}`);
}

// ---------- 4. Tickets in tabs ----------

/** The "Open in tabs" shortcut: the search's tickets, or a column of the board, which the menu asks for. */
async function openResults(tab) {
  const url = tab.url ?? '';
  if (extractSearch(url)) await openSearchTabs(tab);
  else if (extractBoard(url)) await openMenu(tab, 'open-columns');
  else await notify(tab.id, 'err', 'No Jira search or board on this page', 'Open a search, a saved filter or a board, then try again.');
}

/** Opens the first OPEN_TABS_MAX tickets of the search in the tab, in search order. */
async function openSearchTabs(tab) {
  const search = extractSearch(tab.url ?? '');
  if (!search) {
    await notify(tab.id, 'err', 'No Jira search on this page', 'Open a search or a saved filter, then try again.');
    return;
  }
  const result = await runInTab(tab.id, runSearch, [new URL(tab.url).origin, search, OPEN_TABS_MAX]);
  if (!result?.ok) {
    await notify(tab.id, 'err', 'Could not run this search', result?.error ?? 'The page did not answer. Reload it and try again.');
    return;
  }
  if (!result.issues.length) {
    await notify(tab.id, 'warn', 'This search has no tickets', 'Nothing was opened.');
    return;
  }
  await openTicketTabs(tab, result.issues, { more: result.more });
}

/** Opens the tickets of one column of the board, or of all of them with column -1, in board order. */
async function openBoardTabs(tab, column) {
  const data = await boardData(tab);
  if (!data.ok) {
    await notify(tab.id, 'err', 'Could not read this board', data.error);
    return;
  }
  const all = column === -1;
  const picked = all ? null : data.columns[column];
  if (!all && !picked) {
    await notify(tab.id, 'err', 'That column is gone', 'The board changed. Open the menu again.');
    return;
  }
  const where = all ? 'the board' : picked.name;
  const issues = all ? data.columns.flatMap((c) => c.issues) : picked.issues;
  if (!issues.length) {
    await notify(tab.id, 'warn', `No tickets in ${where}`, data.applied.length ? `Filtered by ${data.applied.join(', ')}.` : 'Nothing was opened.');
    return;
  }
  const total = all ? data.columns.reduce((n, c) => n + c.total, 0) : picked.total;
  await openTicketTabs(tab, issues, { total, where });
}

/**
 * Opens the first OPEN_TABS_MAX tickets next to the tab, the first in front, and puts them in one
 * tab group. When some were left out, the first ticket's tab says so once it has loaded: the tab
 * the action started from is behind it by then. Opening them all needs no notice.
 */
async function openTicketTabs(tab, issues, { total, more = false, where }) {
  const origin = new URL(tab.url).origin;
  const shown = issues.slice(0, OPEN_TABS_MAX);
  const created = await createTabs(shown.map((i) => issueUrl(origin, i.key)), tab);
  await groupTabs(created);
  const notice = openTabsNotice({ opened: created.length, total, more: more || issues.length > shown.length, where });
  // Not awaited: the menu waits for this action to finish, and the page may take seconds to load.
  if (notice && created[0]) {
    tabLoaded(created[0].id, origin)
      .then(() => notify(created[0].id, 'warn', notice.title, notice.detail))
      .catch((err) => console.warn('Could not show the notice', err));
  }
}

/**
 * Puts the tabs in one new tab group, without a name: naming it would need the tabGroups
 * permission. Browsers without tab groups, and a single tab, are left as they are.
 */
async function groupTabs(tabs) {
  if (tabs.length < 2 || typeof chrome.tabs.group !== 'function') return;
  try {
    await chrome.tabs.group({ tabIds: tabs.map((t) => t.id), createProperties: { windowId: tabs[0].windowId } });
  } catch (err) {
    console.warn('Could not group the tabs', err);
  }
}

/** Resolves once the tab has loaded a page on origin, or after timeoutMs, or when it is closed. */
function tabLoaded(tabId, origin, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const ready = (t) => t?.status === 'complete' && (t.url ?? '').startsWith(origin);
    const listener = (id, _info, t) => { if (id === tabId && ready(t)) done(); };
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => { if (ready(t)) done(); }, done);
  });
}

// ---------- 5. Keys in selected text ----------

async function openFromSelection(tab, text) {
  const keys = keysInText(text);
  if (!keys.length) {
    await notify(tab.id, 'err', 'No ticket key in the selection', 'Select text that contains a key like ABC-123.');
    return;
  }
  await openKeys(keys, tab);
}

async function openKeys(keys, tab, disposition) {
  const origin = await jiraOriginFor(tab);
  if (!origin) return askForSite(tab);
  const url = keys.length === 1 ? issueUrl(origin, keys[0]) : searchUrl(origin, keysJql(keys));
  await openUrl(url, tab, disposition);
}

async function openTextSearch(text, tab, disposition) {
  const origin = await jiraOriginFor(tab);
  if (!origin) return askForSite(tab);
  await openUrl(searchUrl(origin, textSearchJql(text)), tab, disposition);
}

/** The tab's own Jira site when it is on one, else the site from Options, else null. */
async function jiraOriginFor(tab) {
  const tabOrigin = originOf(tab?.url);
  if (tabOrigin && isJiraCloudHost(new URL(tabOrigin).hostname)) return tabOrigin;
  return siteOrigin((await loadSettings()).jiraSite);
}

/** Without a known Jira site there is nowhere to open a key. Say so and open Options. */
async function askForSite(tab) {
  if (tab) await notify(tab.id, 'err', 'Ticket Kit doesn\'t know your Jira site yet', 'Enter it in Options, or use Ticket Kit once on a Jira tab.');
  await chrome.runtime.openOptionsPage();
}

/** The first time the extension is used on a Jira Cloud tab, that site becomes the default. */
async function rememberSite(tab) {
  const origin = originOf(tab?.url);
  if (!origin || !isJiraCloudHost(new URL(origin).hostname)) return;
  const { jiraSite } = await chrome.storage.sync.get({ jiraSite: '' });
  if (!String(jiraSite).trim()) await chrome.storage.sync.set({ jiraSite: new URL(origin).hostname });
}

/**
 * Carries saved settings over from older versions, once.
 * 1.2 had bugfixTypes (for example "Bug, Defect"); from 1.3 each type has its own line in branchRules.
 * 1.4 had four fixed templates (linkText, plainText, markdown, url); from 1.5 they are formats.
 */
async function migrateSettings() {
  const stored = await chrome.storage.sync.get(null);
  if (typeof stored.bugfixTypes === 'string') {
    if (stored.branchRules === undefined) {
      const lines = stored.bugfixTypes.split(',').map((t) => t.trim()).filter(Boolean).map((t) => `${t} = bugfix`);
      await chrome.storage.sync.set({ branchRules: lines.join('\n') });
    }
    await chrome.storage.sync.remove('bugfixTypes');
  }
  if (LEGACY_FORMAT_KEYS.some((name) => name in stored)) {
    if (!Array.isArray(stored.formats)) await chrome.storage.sync.set({ formats: formatsFromLegacy(stored) });
    await chrome.storage.sync.remove(LEGACY_FORMAT_KEYS);
  }
}

// ---------- 6. Address bar keyword "j" ----------

let latestOmniboxText = '';

chrome.omnibox.onInputStarted.addListener(() => {
  chrome.omnibox.setDefaultSuggestion({ description: 'Type a ticket key like ABC-123, or words to search Jira' });
});

chrome.omnibox.onInputChanged.addListener(async (input, suggest) => {
  const text = input.trim();
  latestOmniboxText = text;
  if (EXACT_KEY.test(text)) {
    chrome.omnibox.setDefaultSuggestion({ description: `Open <match>${escapeXml(text.toUpperCase())}</match>` });
    suggest([]);
    return;
  }
  if (text.length < 2) {
    chrome.omnibox.setDefaultSuggestion({ description: 'Type a ticket key like ABC-123, or words to search Jira' });
    suggest([]);
    return;
  }
  chrome.omnibox.setDefaultSuggestion({ description: `Search Jira for <match>${escapeXml(text)}</match>` });
  const items = await findTickets(text);
  if (latestOmniboxText !== text) return; // the user kept typing
  suggest(items.map((item) => ({
    content: item.key,
    description: `<url>${escapeXml(item.key)}</url> <dim>${escapeXml(item.summary)}</dim>`,
  })));
});

chrome.omnibox.onInputEntered.addListener(async (input, disposition) => {
  const text = input.trim();
  const tab = await activeTab();
  if (EXACT_KEY.test(text)) await openKeys([text.toUpperCase()], tab, disposition);
  else if (text) await openTextSearch(text, tab, disposition);
});

/**
 * Tickets matching words, from Jira's ticket picker. Runs inside a Jira tab when one is open,
 * like every other Jira call. Otherwise it calls Jira from the service worker, which only works
 * if the browser sends the Jira login cookie with extension requests.
 */
async function findTickets(query, preferTab) {
  const origin = await jiraOriginFor(preferTab);
  if (!origin) return [];
  let tabId = preferTab && originOf(preferTab.url) === origin ? preferTab.id : undefined;
  if (tabId === undefined) {
    const [jiraTab] = await chrome.tabs.query({ url: `${origin}/*`, discarded: false });
    tabId = jiraTab?.id;
  }
  if (tabId !== undefined) {
    const result = await runInTab(tabId, pickTickets, [origin, query]);
    if (result?.ok) return result.items;
  }
  try {
    const params = new URLSearchParams({ query, currentJQL: 'ORDER BY updated DESC' });
    const res = await fetch(`${origin}/rest/api/3/issue/picker?${params}`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return [];
    const data = await res.json();
    const seen = new Set();
    return (data.sections ?? []).flatMap((s) => s.issues ?? [])
      .filter((i) => !seen.has(i.key) && seen.add(i.key))
      .map((i) => ({ key: i.key, summary: i.summaryText ?? '' }))
      .slice(0, 6);
  } catch {
    return [];
  }
}

// ---------- 7. Pull requests ----------

async function pullRequests(tab) {
  const key = extractKey(tab.url ?? '');
  if (!key) return { ok: false, error: 'No Jira ticket in this tab.' };
  const result = await runInTab(tab.id, readDev, [new URL(tab.url).origin, key, 'pullrequest']);
  if (!result?.ok) return { ok: false, key, error: result?.error ?? 'The page did not answer. Reload it and try again.' };
  const items = [...result.items].sort((a, b) => (
    (STATUS_ORDER[a.status] ?? 3) - (STATUS_ORDER[b.status] ?? 3) || String(b.updated).localeCompare(String(a.updated))
  ));
  return { ok: true, key, items };
}

/**
 * Exactly one open pull request opens directly. With several, the menu shows the list, or all the
 * open ones open in tabs when the prShortcut setting says so. With none open, the menu shows the rest.
 */
async function openPullRequest(tab) {
  const key = extractKey(tab.url ?? '');
  if (!key) {
    await notifyNoTicket(tab.id);
    return;
  }
  const result = await pullRequests(tab);
  if (!result.ok) {
    await notify(tab.id, 'err', 'Could not read the pull requests', result.error);
    return;
  }
  if (!result.items.length) {
    await notify(tab.id, 'warn', `No pull request linked to ${key}`, "Jira's Development panel lists none.");
    return;
  }
  const open = result.items.filter((p) => p.status === 'OPEN');
  if (open.length === 1) {
    await openUrl(open[0].url, tab);
    return;
  }
  if (open.length > 1 && (await loadSettings()).prShortcut === 'all') {
    await openUrls(open.map((p) => p.url), tab);
    return;
  }
  await openMenu(tab, 'pr');
}

// ---------- The action menu ----------

/**
 * Shows the menu over the page. Where the page can't be scripted, opens it as a small window.
 * level is the screen it opens on; format, for the column picker, the format to copy in.
 */
async function openMenu(tab, level = 'root', format = '') {
  const query = (mode) => new URLSearchParams({ tab: String(tab.id), mode, level, format }).toString();
  const result = await runInTab(tab.id, mountMenu, [chrome.runtime.getURL(`menu.html?${query('overlay')}`)]);
  if (result) return;

  const width = 680;
  const height = 520;
  const win = await chrome.windows.get(tab.windowId).catch(() => null);
  await chrome.windows.create({
    url: chrome.runtime.getURL(`menu.html?${query('window')}`),
    type: 'popup',
    width,
    height,
    focused: true,
    ...(win ? {
      left: Math.max(0, Math.round(win.left + (win.width - width) / 2)),
      top: Math.max(0, Math.round(win.top + Math.min(120, (win.height - height) / 2))),
    } : {}),
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message?.type !== 'string' || !message.type.startsWith('menu:')) return false;
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('menu.html'))) return false;
  handleMenuMessage(message).then(sendResponse, (err) => sendResponse({ ok: false, error: String(err?.message ?? err) }));
  return true;
});

async function handleMenuMessage({ type, tabId, action, args = {}, query, op }) {
  if (type === 'menu:news') {
    const { news } = await chrome.storage.local.get('news');
    if (news) await chrome.storage.local.set({ news: nextNewsState(news, op) });
    return { ok: true };
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (type === 'menu:context') {
    await rememberSite(tab);
    return menuContext(tab);
  }
  if (!tab) return { ok: false, error: 'The tab was closed.' };
  if (type === 'menu:branches') return branchChoices(tab);
  if (type === 'menu:prs') return pullRequests(tab);
  if (type === 'menu:columns') return boardColumns(tab);
  if (type === 'menu:picker') return { ok: true, items: await findTickets(query, tab) };
  if (type === 'menu:run') {
    await runMenuAction(tab, action, args);
    return { ok: true };
  }
  return { ok: false, error: `Unknown request ${type}` };
}

async function runMenuAction(tab, action, args) {
  switch (action) {
    case 'copy-format': return copyTicket(tab, args.id);
    case 'copy-branch': return copyBranch(tab, args);
    case 'copy-list': return copyList(tab, args.id);
    case 'copy-board': return copyBoard(tab, args.id, Number.isInteger(args.column) ? args.column : -1);
    case 'open-board': return openBoardTabs(tab, Number.isInteger(args.column) ? args.column : -1);
    case 'open-search': return openSearchTabs(tab);
    case 'open-url': return openUrl(args.url, tab);
    case 'open-urls': return openUrls(args.urls, tab);
    case 'open-keys': return openKeys(keysInText((args.keys ?? []).join(' ')), tab);
    case 'search-text': return openTextSearch(String(args.text ?? ''), tab);
    case 'options': return chrome.runtime.openOptionsPage();
    case 'shortcuts': return chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    default: throw new Error(`Unknown action ${action}`);
  }
}

/** What the menu needs to draw its first screen. */
async function menuContext(tab) {
  const settings = await loadSettings();
  const url = tab?.url ?? '';
  const origin = originOf(url);
  const key = origin ? extractKey(url) : null;
  const search = origin ? extractSearch(url) : null;
  const board = origin ? extractBoard(url) : null;
  const fields = key ? await resolveFields(tab.id, origin, settings.formats) : { ids: {}, missing: [] };
  const [ticket, selection] = await Promise.all([
    key ? runInTab(tab.id, readTicket, [key, origin, true, Object.values(fields.ids)]) : null,
    tab ? runInTab(tab.id, readSelection, []) : '',
  ]);

  const values = key ? ticketValues(withFields({ ...ticket, key }, fields), origin) : null;
  const { news } = await chrome.storage.local.get('news');
  return {
    ok: true,
    news: pendingNews(news),
    host: origin ? new URL(origin).host : '',
    key,
    ticket: key ? {
      summary: ticket?.summary ?? '',
      type: ticket?.type ?? '',
      branch: branchName(branchPrefix(ticket?.type, settings), key, ticket?.summary,
        { template: settings.branchTemplate, type: ticket?.type }),
    } : null,
    // The command a format's shortcut runs, and its copy of this ticket for the menu to show.
    formats: settings.formats.map((f, i) => ({
      id: f.id,
      name: f.name,
      kind: f.kind,
      list: f.list,
      template: f.template,
      command: FORMAT_COMMANDS[i] ?? null,
      preview: values ? buildFormatClipboard(f, values).preview : '',
    })),
    search: search ? (search.jql ?? `Saved filter ${search.filterId}`) : null,
    board: board ? { id: board.boardId } : null,
    selectionKeys: keysInText(selection ?? ''),
  };
}

// ---------- Shared plumbing ----------

async function loadSettings() {
  return settingsFrom(await chrome.storage.sync.get(null));
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function originOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Opens each https link in its own tab, at most OPEN_TABS_MAX. Pull requests live outside Jira,
 * where Ticket Kit can't show a notice, so a cut list only gets the amber badge, on the first
 * new tab, which is the one in front.
 */
async function openUrls(urls, tab) {
  const list = [...new Set((Array.isArray(urls) ? urls : []).filter((u) => /^https:\/\//.test(u ?? '')))];
  const created = await createTabs(list.slice(0, OPEN_TABS_MAX), tab);
  if (list.length > OPEN_TABS_MAX && created[0]) await notify(created[0].id, 'warn', null, null, { toast: false });
}

/** Opens each link in its own tab right after `tab`, in the given order, the first in front. Returns the new tabs. */
async function createTabs(urls, tab) {
  const created = [];
  for (const [i, url] of urls.entries()) {
    created.push(await chrome.tabs.create({
      url,
      active: i === 0,
      ...(tab ? { windowId: tab.windowId, index: tab.index + 1 + i, openerTabId: tab.id } : {}),
    }));
  }
  return created;
}

/** Opens a link next to the tab, honouring the address bar's disposition when there is one. */
async function openUrl(url, tab, disposition = 'newForegroundTab') {
  if (!/^https:\/\//.test(url ?? '')) throw new Error('Refusing to open a link that is not https');
  if (disposition === 'currentTab' && tab) {
    await chrome.tabs.update(tab.id, { url });
    return;
  }
  await chrome.tabs.create({
    url,
    active: disposition !== 'newBackgroundTab',
    ...(tab ? { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id } : {}),
  });
}

async function runInTab(tabId, func, args) {
  if (tabId === undefined) return undefined;
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
    return injection?.result;
  } catch (err) {
    // chrome:// pages, the Web Store, other sites in Dia, and closed tabs refuse scripts.
    console.warn('Could not run in tab', err);
    return undefined;
  }
}

function notifyNoTicket(tabId) {
  return notify(tabId, 'err', 'No Jira ticket on this page', 'Open a ticket, then try again.');
}

/** Writes to the clipboard, or shows an error and returns false. */
async function copyOrReport(tabId, clip) {
  try {
    await writeClipboard(clip);
    return true;
  } catch (err) {
    console.error('Clipboard write failed', err);
    await notify(tabId, 'err', 'Could not write to the clipboard', 'Try again. If it keeps failing, reload the extension.');
    return false;
  }
}

/**
 * Badge on the toolbar icon for 2.5 seconds, plus a notice in the page when the page allows scripts.
 * Without a tabId the badge goes on every tab and there is no notice; toast: false skips it too.
 */
async function notify(tabId, kind, title, detail, { toast = true } = {}) {
  const { text, color } = BADGE[kind];
  try {
    await Promise.all([
      chrome.action.setBadgeBackgroundColor({ tabId, color }),
      chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' }),
      chrome.action.setBadgeText({ tabId, text }),
    ]);
    setTimeout(() => chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {}), 2500);
  } catch (err) {
    console.warn('Could not set badge', err);
  }
  if (tabId !== undefined && toast) await runInTab(tabId, showToast, [kind, title, detail]);
}

// The service worker has no DOM, so the clipboard write happens in an offscreen document.
let creatingOffscreen;

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing.length > 0) return;
  creatingOffscreen ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['CLIPBOARD'],
    justification: 'Write the copied Jira link to the clipboard.',
  }).finally(() => { creatingOffscreen = undefined; });
  await creatingOffscreen;
}

async function writeClipboard({ html, text }) {
  await ensureOffscreen();
  const ok = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'copy', html, text });
  if (ok !== true) throw new Error('The offscreen document could not copy');
}
