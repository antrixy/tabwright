# TabWright

Bulk operations on multi-selected tabs, from the tab strip right-click menu.

Select several tabs (Cmd/Ctrl+click, or Shift+click for a range), right-click any
tab in the selection, and pick an operation from the **TabWright** submenu:

| Operation | Effect |
| --- | --- |
| Sort selected by domain | Reorders the selection alphabetically by hostname, ties broken by title. |
| Group selected by domain | Creates a labelled tab group per hostname. Domains with one tab are left alone. |
| Reverse selected order | Reverses the selection's strip order. |
| Close duplicate URLs in selection | Closes tabs whose exact URL already appears further left. |

Right-clicking a tab *outside* the selection acts on that tab alone, matching the
rest of Chrome's tab strip menu. Pinned tabs are always excluded.

## Tabs already in a group

**Sort** and **Reverse** refuse a selection containing tabs that belong to a tab
group, and say so in a notification.

This is not caution. Chrome keeps tab groups contiguous in the strip and
enforces that during a move, which means a move that crosses a group boundary
gets rewritten underneath the extension: the resulting order differs from the
one it computed, and a group can lose a member without anything reporting an
error. Both were measured on Chrome 151 — see
[test/EVIDENCE.md](test/EVIDENCE.md).

**Group by domain** and **Close duplicate URLs** are unaffected and work
normally on grouped tabs. Grouping does move tabs to keep groups adjacent, but
that is Chrome doing its job rather than the extension losing track of its own
plan.

To sort a group's contents, ungroup first.

## Requirements

Chrome 150 or later. The `"tab"` context for `chrome.contextMenus` landed in 150;
on earlier versions the menu items will not appear.

## About the `"tab"` context

Chrome 150's release note says items "receive all selected tabs when multiple are
selected." Observed on 151.0.7922.138, that is menu placement only — the click
carries no selection data. `OnClickData` contains exactly `editable`,
`menuItemId`, and `pageUrl`, the handler fires once per click rather than once per
selected tab, and the selection still has to be read with
`chrome.tabs.query({ highlighted: true })` as it always did.

That is worth knowing before you build on the context expecting new plumbing.

## Permissions

- `contextMenus` — the menu items.
- `tabs` — reading tab URLs, which sorting, grouping, and deduping all require.
  This surfaces to users as "Read your browsing history."
- `tabGroups` — labelling created groups.
- `notifications` — surfacing refusals and failures that would otherwise be
  silent.

No host permissions, no content scripts, no network access. Nothing is read from
page content and nothing leaves the browser.

## Layout

```
extension/          what ships -- load this directory unpacked
  manifest.json
  background.js     glue: queries Chrome, executes the plan
  src/ops.js        pure logic, no chrome.* access
  icons/
test/
  selftest.js       runs under plain Node, no dependencies
docs/
  SCOPE.md
```

Everything inside `extension/` is the extension; everything outside it is
development scaffolding and is excluded from the packaged zip.

## Development

```
npm test        # node test/selftest.js
npm run package # zips extension/ for the Chrome Web Store
```

To load unpacked: **chrome://extensions** -> Load unpacked -> select the
`extension/` directory, not the repository root.

Chrome-dependent behaviour is verified by hand in a separate browser profile.
See [docs/SCOPE.md](docs/SCOPE.md) for what is and isn't covered.

## Licence

MIT. See [LICENSE](LICENSE).
