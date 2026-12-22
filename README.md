# Ticket Kit

A browser extension for people who live in Jira Cloud. It copies the open ticket, a whole search or a board column in
formats you define (a link named after the ticket, Markdown, the URL, the bare key, or your own), copies a branch name,
opens tickets from selected text or the address bar, opens a board column or a search in tabs, and opens a ticket's
pull request. One shortcut opens a menu with
every action, searchable by text.

Works in Chrome, Edge and other Chromium browsers (Dia included) with Jira Cloud sites on `atlassian.net`.
Self-hosted Jira (Server or Data Center) isn't supported.

## What it does

| Action | Default shortcut | Result |
|---|---|---|
| Open the action menu | Alt+Shift+K | A menu over the page with every action for the tab. Type to filter, type a key like `PAY-1284` to open it, or type words to search Jira. |
| Copy in format 1 | Alt+Shift+J, or click the toolbar icon | By default a rich link reading `PAY-1284 - Summary`. Teams, Outlook, Slack and Confluence paste it as a link; terminals and commit dialogs get the plain text. |
| Copy in format 2 to 5 | none, set your own (Alt+Shift+2 to 5 suggested) | Out of the box: Markdown, URL and Key (`PAY-1284`). Also in the menu and on the toolbar icon's right-click menu. |
| Copy as… | none, set your own | A menu with every format. Enter or 1 to 9 copies in that format. |
| Copy branch name | Alt+Shift+B | `bugfix/PAY-1284-refund-export-skips-orders-with-an`. The shape follows your template, the prefix your rules per issue type. In the menu you also get the other prefixes and the branches already linked in Jira. Alt+Enter copies `git switch -c ...` instead. |
| Open pull request | Alt+Shift+P | Opens the ticket's only open pull request, or lists them all (open, merged, declined) in the menu. Shift+Enter in the list opens every pull request it shows, each in its own tab. A setting makes the shortcut open all the open ones straight away. |
| Copy results as a list | none, set your own | On a Jira search, saved filter or list view: up to 100 tickets in format 1. The menu offers every format. On a board it asks for a column first. |
| Copy a board column | a format's shortcut on a board | On a kanban board, or the active sprint of a scrum board, the menu asks for a column (or all of them) and copies up to 100 of its tickets in that format. It follows the filter, the quick filters and the people you picked above the board. |
| Open in tabs | none, set your own | On a board the menu asks for a column (or all of them); on a search or saved filter it takes the results. Opens up to 20 tickets, each in its own tab, in board or search order. The first comes to the front and all of them go in one tab group. |
| Open in Jira | right-click selected text | Opens the key in the selection. Several keys open one search. Works on any site. |
| Address bar keyword | type `j` and a space | `j PAY-1284` opens the ticket; `j refund export` suggests matching tickets. |

A format's shortcut copies the open ticket wherever one is open: the full issue view, a ticket opened on a board, and
the selected row in search detail view. With no ticket open it copies the whole search, or on a board asks for a column. Right-clicking a ticket key on a board or in search results also offers "Copy Jira link".

After each action a short notice appears at the bottom of the page and the toolbar icon shows a badge:
green ✓ for done, amber ! for done with a caveat (for example the summary couldn't be read), red ! for nothing done.

Browsers let an extension preset only four shortcuts, so Copy as…, formats 2 to 5, "Copy results as a list" and
"Open in tabs" start without one. Set them, or change the others, on the browser's extension shortcuts page (`chrome://extensions/shortcuts`).

## Install

From the [Chrome Web Store](https://chromewebstore.google.com/detail/ticket-kit/pgjdhibiaciajnapbghgipafjdobmikj).
Bugs and ideas: [open an issue](https://github.com/lodovicoazzini/ticket-kit/issues).

From source:

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that holds `manifest.json`.
4. Pin Ticket Kit from the puzzle icon in the toolbar.

### In Dia

Dia doesn't deliver browser-scoped extension shortcuts. On its extension shortcuts page, set each Ticket Kit shortcut's
scope to **Global** and pick combinations no other app uses. A global shortcut also works while another app is in front;
it then acts on the active tab of the Dia window you used last.

## Settings

Right-click the toolbar icon and pick **Options**. Settings sync with your browser profile.

**Copy formats.** A list of up to 20 formats. Each has a name, a kind, a template and a list style. Templates use
these placeholders: `{key}`, `{summary}`, `{url}`, `{type}`, `{status}`, `{project}`.

Any other Jira field works too. Write its name as Jira shows it, its name as JQL shows it, or its ID, in braces:
`{Developer}`, `{Story Points}`, `{Developer[User Picker (single user)]}`, `{cf[10050]}`, `{assignee}`,
`{customfield_10050}`. Case doesn't matter. A name matches a field's ID first, then its name, then its JQL name.
When two fields share a name, plain `{Developer}` takes the first one Jira lists; JQL adds the type in brackets to
tell them apart, so the JQL name or the ID picks the right one. Jira translates the names of standard fields into each
person's language, so a format shared with colleagues should use their IDs (`assignee`, `reporter`, `priority`,
`labels`, `components`, `fixVersions`, `duedate`, `parent`). People show their display name, options their value,
versions, components and sprints their name, a parent its key, and lists are joined with `, `. Rich-text fields such
as Description are left out.

A colon and a number after a name keep only that many characters: `{summary:5}` copies `Refun`, and
`{Developer:5}` copies `Marco`. Characters count as you see them, so an accented letter or an emoji is one. Spaces
left at the end of a cut go, and in Markdown formats brackets are escaped after the cut. `{url}` is never cut.

Names separated by `|` are tried in turn, and the first with a value wins: `{assignee|Developer}` gives the assignee,
or the developer when the ticket is unassigned. Text in double quotes is a last choice, used when everything before it
is empty: `{assignee|Developer|"nobody yet"}`. The text can't hold `|`, `{` or `}`. A name Jira doesn't have counts as
empty, so the next one is tried, and the notice still warns. A limit goes at the end and applies to the value picked:
`{assignee|Developer:5}`.

When a value is empty, the separator next to it goes too, and so do brackets left empty:
`{key} ({assignee}, dev {Developer})` gives `PAY-1302 (dev Marco Bianchi)` on an unassigned ticket, and
`{key} ({assignee})` gives `PAY-1302`. A name Jira doesn't have stays as typed, and the notice says so.

| Kind | What it copies |
|---|---|
| Rich link | A link for rich editors plus a plain-text version for terminals, each with its own template. |
| Markdown | Plain text. Brackets in the values are escaped, the URL is left as is. |
| Plain text | Plain text, values as they are. |

| Format | Kind | Template | In a list |
|---|---|---|---|
| 1 Link | Rich link | `{key} - {summary}`, plain text the same | Bulleted list |
| 2 Markdown | Markdown | `[{key} - {summary}]({url})` | Bulleted list (`- ` lines) |
| 3 URL | Plain text | `{url}` | One per line |
| 4 Key | Plain text | `{key}` | One per line |

"In a list" says how a search or a board column pastes: a bulleted list, one per line, or comma-separated
(`PAY-1284, PAY-1290`). Formats 1 to 5 get a shortcut by their place in the list; move a format up to give it one.
Formats from 1.4 (link text, plain text, Markdown, URL) carry over as the first three.

In a rich link the whole link text links to the ticket. To make only part of it clickable, write that part as a
Markdown link: `[{key}]({url}) - {summary}` pastes as a link reading `PAY-1284` followed by the summary as plain text.
Square brackets without `(url)` right after them are ordinary characters, so `[{key}] {summary}` is still one link.

**Branch names.** A template, `{prefix}/{key}-{summary}` by default, with `{prefix}`, `{key}`, `{summary}` and `{type}`.
`{summary}` is the summary in lowercase words joined by dashes, cut at the last whole word within 40 characters;
`{summary:20}` sets another limit, and so does `{type:10}`. When the prefix or the summary is
empty, the `/`, `-` or `_` next to it goes too, and characters git refuses become dashes. Examples: `{prefix}/{key}`
gives `bugfix/PAY-1284`, `{key}_{summary}` gives `PAY-1284_refund-export-skips-orders-with-an`.

The prefix comes from one rule per line, `Issue type = prefix`, plus a prefix for every other type. Leave a prefix empty
for branch names without one. Defaults: `Bug = bugfix`, everything else `feature`. A team that uses `fix/` and `chore/`
might write:

```
Bug = fix
Task = chore
Spike =
```

**Pull requests.** With several open pull requests on a ticket, the Open pull request shortcut shows the list
(the default) or opens all the open ones in new tabs.

**Jira site.** Your Jira Cloud address, like `your-team.atlassian.net`. Ticket Kit fills it in the first time you use it
on a Jira tab. It's used where there's no Jira tab to go by: "Open in Jira" on selected text, the `j` keyword, and ticket
search in the menu.

## Privacy and permissions

Ticket Kit talks only to your Jira site, from your browser, with the login you already have. It has no server, sends
nothing anywhere else and collects no analytics. See [store/privacy-policy.md](store/privacy-policy.md).

| Permission | Why |
|---|---|
| `https://*.atlassian.net/*` | Read the ticket from your Jira site, also when a global shortcut arrives without tab access. |
| `activeTab` | Read the current tab's address after you press a shortcut, click the icon or use a menu entry. |
| `scripting` | Run the ticket lookup and the notice in that tab. |
| `contextMenus` | The right-click entries. |
| `offscreen`, `clipboardWrite` | A hidden page writes to the clipboard, because the service worker has no DOM. |
| `storage` | Your settings. |

There is no content script: nothing runs on a page until you use the extension there.

## How it works

- The ticket key comes from the tab address (`/browse/KEY`, `/jira/browse/KEY`, `?selectedIssue=KEY`) or from the
  right-clicked link. A board comes from `/boards/ID` in the address.
- Every Jira call runs inside a Jira tab, as a same-origin request with your session cookie, so no API token is needed:
  `/rest/api/3/issue/{key}` for ticket details, `/rest/api/3/search/jql` for lists, `/rest/api/3/issue/picker` for
  ticket search. If the ticket call fails, the summary comes from the tab title or the page heading.
- After an update the menu shows a short What's new note, kept in `chrome.storage.local`. It goes away when closed
  with ×, when its link is used, or after the menu has shown it five times. New installs don't get one.
  The notes live in `WHATS_NEW` in `lib/format.js`; a release that adds one says what changed since the last version
  in the store.
- When a format names a Jira field, `/rest/api/3/field` turns the name into a field ID, once per site while the
  service worker runs. The ticket, search and board calls then ask for those fields as well.
- Boards come from Jira's Agile API, `/rest/agile/1.0/board/{id}/configuration` for the columns and
  `/rest/agile/1.0/board/{id}/issue` for the tickets, one query per column. A scrum board adds its active sprints, a
  kanban board its sub-filter. Quick filters (`?quickFilter=` in the address) add their JQL, the board's Filter button adds
  the JQL it writes into the address (`?filter=`), and people picked above the board (`?assignee=`) add an assignee
  clause. The search box and the label, type and epic filters aren't applied; the
  notice says so when one is on.
- Open in tabs stops at 20 tabs. The tickets go in one tab group with no name, because `chrome.tabs.group` needs no
  permission while naming a group needs `tabGroups`, which Chrome shows as a warning. When the cap leaves tickets out,
  the notice appears in the first ticket's tab once it has loaded, since the board or search is behind it by then.
  Pull requests open outside Jira, where Ticket Kit can't show a notice, so a cut list there only gets the amber badge.
- Branches and pull requests come from the data behind Jira's Development panel, `/rest/dev-status/latest/issue/detail`.
  Atlassian doesn't document that endpoint. If it changes, those two actions show an error and the rest keeps working.
- Jira's built-in filters (negative ids) don't share their JQL, so for those the extension asks you to run the search first.
- The menu is `menu.html`, shown in a frame over the page. While it's open, keys pressed on the page don't reach Jira,
  so a fast typist doesn't trigger Jira's single-key shortcuts. On pages the extension can't run in it opens as a
  small window instead.
- With no Jira tab open, ticket suggestions in the address bar call Jira from the service worker. That only works when
  the browser sends your Jira login with extension requests.

## Development

```sh
npm test              # unit tests, Node 20 or later, no dependencies
npm run package       # dist/ticket-kit-<version>.zip for the Web Store
npm run screenshots   # store images into store/images/ (needs Google Chrome and python3)
python3 tools/make-icons.py   # redraw the icons
```

After changing the code, click the reload arrow on the extension's card in `chrome://extensions`.

Manual checks before a release, on a Jira Cloud site of your own:

- [ ] On a ticket, Alt+Shift+J copies the link. Pasted into a rich editor it's a link; into a terminal it's text.
- [ ] With Link text `[{key}]({url}) - {summary}`, the pasted link covers only the key and the summary is plain text.
- [ ] A Plain text format `{key} ({assignee}, {priority})` copies both values; on an unassigned ticket it copies `KEY (Priority)`.
- [ ] A custom field by name, like `{Story Points}`, copies its value from a ticket, a search and a board column. `{Nope}` stays as typed and the notice warns.
- [ ] Right-click the icon: Copy as Markdown escapes brackets in the summary; Copy as URL gives `/browse/KEY`; Copy as Key gives `KEY`.
- [ ] Updating from 1.4 keeps a custom link text, Markdown and URL template as formats 1 to 3, and adds Key.
- [ ] Bind Alt+Shift+4 to format 4: on a ticket it copies the key; on a search, the keys one per line.
- [ ] Set Key to comma-separated: on a search, format 4 copies `PAY-1, PAY-2`.
- [ ] Bind Copy as…: on a ticket it lists every format; 4 copies the key. On a board it goes on to the columns.
- [ ] Add a format, rename it, move it to place 2: the icon's right-click menu and the Shortcuts card follow.
- [ ] On a kanban board, format 4's shortcut lists the columns with counts; Enter copies that column's keys. "All columns" copies them all.
- [ ] On a scrum board the columns hold the active sprint. A board without an active sprint shows an error.
- [ ] Set a filter with the board's Filter button (the address gets `?filter=`): the counts match the board and the notice says "Filtered by the board filter".
- [ ] Switch on a quick filter and a person above the board: the counts drop and the notice names the filters. With text in the board's search box the notice says it isn't applied.
- [ ] On a team-managed board, the columns and counts match the board.
- [ ] Alt+Shift+K opens the menu; typing filters it; Escape closes it; Alt+Shift+K again closes it too.
- [ ] Alt+Shift+B copies a branch name with the prefix your rules give that issue type. The menu lists the other prefixes and existing branches; Alt+Enter copies the git command.
- [ ] With Branch name `{prefix}/{key}`, Alt+Shift+B copies `bugfix/KEY` on a bug.
- [ ] `{key} ({assignee|Developer|"nobody"})` copies the assignee; on an unassigned ticket the developer; with neither, `nobody`.
- [ ] `{key} {summary:5}` copies the key and the summary's first five characters. Branch name `{prefix}/{key}-{summary:20}` stops at the last whole word within 20 characters.
- [ ] Alt+Shift+P opens the only open pull request, or the list. A ticket without pull requests shows "No pull request linked".
- [ ] In the pull request list, Enter opens the selected one; Shift+Enter opens all shown in tabs after the Jira tab; typing "open" first limits it to the open ones.
- [ ] With the Pull requests setting on "opens all the open ones", Alt+Shift+P on a ticket with two open pull requests opens both.
- [ ] On a search, Copy results as a list copies the tickets in screen order. Off a search, the menu has no "This search" group.
- [ ] On a board, Copy results as a list opens the column picker in format 1.
- [ ] Select a key on another site, right-click, Open in Jira opens it. Two keys open one search.
- [ ] `j KEY` in the address bar opens the ticket; `j some words` suggests tickets.
- [ ] Load 1.4 unpacked, then update the folder to this version and reload: the menu shows "New in 1.6" five times, then stops. × hides it at once; "Set them up in Options" opens Options and hides it.
- [ ] In a fresh profile, Options shows the Jira site as not set, and it fills in after the first use on a Jira tab.
- [ ] On `chrome://extensions`, Alt+Shift+K opens the menu as a small window; other shortcuts show a red badge.

## Publishing

`store/listing.md` has every field of the Chrome Web Store dashboard ready to paste. Raise `version` in `manifest.json`,
run `npm test` and `npm run package`, and upload the zip.

## Files

| Path | What it holds |
|---|---|
| `manifest.json` | Permissions, shortcuts, address bar keyword, icons. |
| `background.js` | Service worker: shortcuts, icon click, right-click menus, address bar keyword, the menu's requests, clipboard, badge. |
| `menu.html`, `menu.js`, `menu.css` | The action menu. |
| `lib/format.js` | Key, search and board detection, formats, templates, escaping, branch names, lists. Pure, tested with Node. |
| `lib/inject.js` | Code that runs inside the Jira tab: ticket lookup, Development panel, search, board columns, ticket picker, selection, notice, menu frame. |
| `offscreen.html`, `offscreen.js` | Writes to the clipboard. |
| `options.html`, `options.js`, `options.css` | Settings page. |
| `icons/` | Toolbar icons, drawn by `tools/make-icons.py`. |
| `test/` | Unit tests. |
| `tools/package.sh`, `tools/screenshots.sh` | Build the store zip and the store images. |
| `store/` | Store texts, privacy policy, images and the pages they're rendered from. |

## License

MIT, see [LICENSE](LICENSE).

Ticket Kit is not made by or affiliated with Atlassian. Jira is a trademark of Atlassian.
