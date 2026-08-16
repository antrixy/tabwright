# Scope

What is covered, what is not, and what is deliberately excluded.

## Covered by selftest

Two suites, both dependency-free. `npm test` runs both.

`test/selftest.js` — `extension/src/ops.js` in full, 50 checks over `domainOf`, `groupedIds`,
`resolveSelection`, `anchorIndex`, `sortByDomain`, `reverseOrder`,
`duplicateIds`, `groupByDomain`. Includes hostless URLs (`about:`, `file:`),
`chrome://` and `chrome-extension://` hostname parsing, `www.` normalisation,
pinned exclusion, click-outside-selection, deterministic tie-breaking,
index-vs-query-order independence, unknown and absent URLs, and group id `0`
as a real group.

`test/gluetest.js` — `extension/background.js`, 24 checks against a fake
`chrome` global. Covers the failure paths that manual testing cannot reach
reliably: a rejecting `tabs.query`, a `tabs.move` that resolves short, a
grouping loop that fails after creating one group, plus the refusal firing for
sort and reverse and *not* firing for group and dedupe. Both defects found in
review reproduce as failures here when the fixes are reverted.

## Verified by hand

Chrome 151.0.7922.138 (arm64), macOS 26.5.2, unpacked. Raw before/after states
for everything below are in [test/EVIDENCE.md](../test/EVIDENCE.md); the
procedure is [test/SMOKE.md](../test/SMOKE.md).

- Menu appears under a collapsed **TabWright** parent for a multi-tab selection.
- Sort by domain reorders correctly across `http` and `chrome://` tabs.
- Group by domain creates labelled groups and skips singleton domains.
- `OnClickData` shape and single-fire-per-click behaviour (see README).
- Sort and reverse refuse a selection containing grouped tabs, and say so.
- Group by domain and dedupe proceed on such a selection — the refusal is
  narrow by design. Both can still change group membership as a side effect;
  neither does so silently in a way the user did not ask for.
- Split view survives sort and reverse. Chrome keeps split panes adjacent and
  rewrites the arrangement to do so, rather than breaking the split.
- Dedupe keeps the leftmost duplicate by index. It does not read group
  membership at all, so it closes a grouped tab whenever that tab is the later
  duplicate — which shrinks the group. Run 7 happened to have the grouped copy
  on the left, so it survived; that was the arrangement, not a rule.
- The notification path renders. Confirmed for both refusal messages.

## Measured, and why the refusal exists

Three runs on Chrome 151 established that operations moving a block of tabs
cannot be trusted across a group boundary:

- Sort produced an order different from the one `sortByDomain` computed.
- A group member was evicted by a move and did not return; the group shrank
  from two members to one, silently.
- `tabs.group` repositions tabs to satisfy Chrome's group-contiguity rule, and
  shrinks the source group when it pulls a member out.
- No absorption was observed in any run: an ungrouped tab placed beside or
  between group members never joined the group.

**Split view is the same mechanism with a much milder consequence.** A split is
two adjacent tabs sharing a `splitViewId`, and Chrome enforces that adjacency
during a move exactly as it does for groups. But nothing is destroyed: in
testing the panes stayed together, kept their `splitViewId`, and an intervening
tab was pushed aside rather than inserted between them. The only cost is that
the resulting order differs from the one computed.

Sort and reverse therefore refuse rather than proceed. Group by domain does not:
its repositioning is Chrome working correctly, and refusing there would make the
extension useless on a grouped strip. Dedupe never moves anything.

## Not yet verified

Accepted gaps at v0.1.0. None is expected to change the shape of the refusal
policy, since all four operations now have measured behaviour on grouped tabs.

- Selection entirely inside one group. Sort and reverse refuse it today, which
  is conservative — contiguity is satisfiable within a group's own range, so
  this may be safe to allow later.
- Pinned tabs mixed into a selection. Excluded by `resolveSelection`, and the
  anchor cannot land before the pinned block, but this has not been exercised
  against a strip that starts with pinned tabs.
- Selection spanning multiple windows. `selectedTabs` filters by `windowId`, so
  this should degrade to the current window; untested. Chrome's tab strip does
  not permit multi-select across windows, so it may not be constructible.
- Rejected `chrome.tabs.*` calls. The error path shares its notification
  mechanism with the refusal path, which is verified, but a genuine rejection
  has never been triggered.

## Excluded by design

- **Split-view selections are allowed.** Sort and reverse do not refuse a
  selection containing split panes, even though Chrome may reorder around them.
  The grouped-tab refusal exists to prevent silent destruction; there is nothing
  to destroy here, and blocking a deliberate two-tab arrangement to avoid an
  approximate ordering would cost more than it saves. A focused split also
  satisfies the two-tab minimum on its own, so an operation can act on both
  panes without a deliberate multi-select.
- **Sort and reverse gather the selection into a contiguous block.** The moved
  tabs land consecutively from the leftmost selected index, so unselected tabs
  that sat between them end up to the right. Selecting tabs at indices 0, 1 and
  4 and sorting leaves them at 0, 1 and 2. This is a consequence of passing one
  anchor index to `chrome.tabs.move`, and it is very likely the more useful
  behaviour, but it is not "reorder in place" and should not be described that
  way.
- **Sort and reverse refuse grouped selections rather than working around them.**
  Partitioning the selection by group and moving each partition within its own
  range would preserve more functionality, but it is more code, needs its own
  measured invariants, and would still surprise anyone expecting one ordering
  across the whole selection. Refusal is legible; a partial reorder is not.
- **No confirmation on dedupe.** Closing tabs is the one irreversible operation
  here. Chrome's own Ctrl/Cmd+Shift+T reopens them, so a modal would add friction
  to the common case to guard an uncommon one. Revisit if it bites in practice.
- **Grouping moves tabs, and that is Chrome's doing.** Tab groups are contiguous
  by construction, so `chrome.tabs.group` repositions whatever it must to make
  each group adjacent. TabWright asks only for the grouping; the movement is not
  its choice and cannot be opted out of. If a grouped tab is pulled into a new
  group, its former group shrinks and may be left with a single member, which
  Chrome keeps rather than dissolving.

  An earlier version of this document claimed the opposite — that groups form
  around existing positions without moving tabs. That was never true. It is
  recorded here rather than quietly deleted because the claim shaped the design
  rationale for a release.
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
