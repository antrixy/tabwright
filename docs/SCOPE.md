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

- Copy selection as Markdown links. Needs an offscreen document with
  `reason: ["CLIPBOARD"]`, since service workers cannot write to the clipboard.
- Whether the gap between the Chrome 150 release note and the `contextMenus`
  reference is worth raising on `chromium-extensions@`. One negative observation
  on one build is thin; a comparison of `OnClickData` for in-selection versus
  out-of-selection clicks would make it concrete.
