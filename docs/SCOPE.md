# Scope

What is covered, what is not, and what is deliberately excluded.

## Covered by selftest

`extension/src/ops.js` in full — 38 checks over `domainOf`, `resolveSelection`,
`anchorIndex`, `sortByDomain`, `reverseOrder`, `duplicateIds`, `groupByDomain`.
Includes hostless URLs (`about:`, `file:`), `chrome://` and `chrome-extension://`
hostname parsing, `www.` normalisation, pinned exclusion, click-outside-selection,
deterministic tie-breaking, and index-vs-query-order independence.

## Verified by hand

Chrome 151.0.7922.138 (arm64), macOS 26.5.2, unpacked in a dedicated test
profile:

- Menu appears under a collapsed **TabWright** parent for a multi-tab selection.
- Sort by domain reorders correctly across `http` and `chrome://` tabs.
- Group by domain creates two labelled groups and skips singleton domains.
- `OnClickData` shape and single-fire-per-click behaviour (see README).

## Not yet verified

Each of these needs a manual pass before a store submission:

- Tabs already belonging to a group — behaviour of `tabs.move` on grouped tabs.
- Pinned tabs mixed into a selection. Excluded by `resolveSelection`, but the
  resulting anchor index has not been checked against a strip that starts with
  pinned tabs.
- Selection spanning multiple windows. `selectedTabs` filters by `windowId`, so
  this should degrade to the current window; untested.
- Split view (present in Chrome 151). Unknown interaction with `tabs.move`.
- Rejected `chrome.tabs.*` calls — the error path and notification are written
  but have not been triggered.

## Excluded by design

- **No confirmation on dedupe.** Closing tabs is the one irreversible operation
  here. Chrome's own Ctrl/Cmd+Shift+T reopens them, so a modal would add friction
  to the common case to guard an uncommon one. Revisit if it bites in practice.
- **Grouping does not move tabs.** Groups form around existing positions rather
  than pulling members together, so a non-member tab can end up between two
  groups. Chrome's built-in "Add Tabs to New Group" does move them. Leaving tabs
  in place is the less destructive of the two, and sorting first is available for
  anyone who wants contiguity.
- **Dedupe matches exact URLs only.** No fragment stripping, no query-parameter
  normalisation, no trailing-slash equivalence. Anything looser would close tabs
  the user considers distinct.
- **No options page.** Four fixed operations, no configuration.

## Open

### Copy selected as Markdown (v0.2)

Fifth menu item. Copies the selection as a Markdown list, one link per line:

```markdown
- [Chrome Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs)
- [GitHub -- TabWright](https://github.com/antrixy/tabwright)
```

Chosen over a plain URL list because the title is the part that cannot be
reconstructed later. Acts on the existing selection, so it shares
`resolveSelection` and needs no new scope.

Decisions, settled up front because they are cheap now and breaking later:

- Escape `[` and `]` in titles; wrap URLs containing parentheses in `<>`.
  A title with a bracket otherwise breaks the link syntax outright.
- Take `tab.title` raw. No trimming of `Article -- Section -- Site` chains and
  no substituting the URL for a still-loading tab -- both are guesses about
  what the user meant.
- Order by strip index, not query order. Same fix already applied to
  `duplicateIds` and `reverseOrder`.
- Bullet character is `-`.

Blocked on plumbing, not logic. Service workers cannot write to the clipboard,
so this needs an offscreen document with `reason: ["CLIPBOARD"]`: a new
`offscreen` permission, two new files, and a message round trip. That is the
first stateful thing in the extension and the first that can fail silently in a
new way, so it wants its own verification pass rather than riding along with the
untested `tabs.move` paths above.

The pure half -- tabs in, Markdown string out -- has no Chrome dependency and
could land in `ops.js` with tests ahead of the clipboard work.

### Other

- Whether the gap between the Chrome 150 release note and the `contextMenus`
  reference is worth raising on `chromium-extensions@`. One negative observation
  on one build is thin; a comparison of `OnClickData` for in-selection versus
  out-of-selection clicks would make it concrete.

### Rejected

- **Tab Half-Life** -- badge count of stale tabs (`tabs.lastAccessed`, `frozen`)
  with a side panel listing them oldest-first. Rejected as a TabWright feature:
  every other operation acts on a selection the user made deliberately, and
  finding stale tabs is by definition something you cannot select for. It would
  need window-wide scope plus a badge and side panel, which is a different
  product surface rather than a fifth menu item.
