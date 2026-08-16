# Smoke — v0.1.0 gate

Five scenarios standing between the current tree and a `v0.1.0` tag. Each is
written as a prediction with a falsifier, not a poke: the point of the pass is
to find out which predictions are wrong, and each wrong one is a finding.

Rig: Chrome 151.0.7922.138 (arm64), macOS 26.5.2, `extension/` loaded unpacked
in a dedicated profile. Service worker console open throughout — several of the
failure modes below are silent in the UI and visible only there.

Fill in **Observed** and **Verdict** as you go. Verdicts: CONFIRMED (prediction
held), FALSIFIED (finding), or BLOCKED.

## Where the predictions come from

Two of these are not guesses. MDN documents the WebExtensions `tabs` API
including Chrome-specific divergences, and it states outright:

- `tabs.group` — all tabs in a group must be adjacent, **and tabs are moved if
  needed**; pinned tabs are unpinned before grouping.
- `tabs.move` — a tab **joins a group** when the move places it between tabs
  that are part of that group.
- `tabs.move` — in Chrome, moving a tab away from its split-view partner
  **removes the split view**.
- `tabs.move` — the pinned-boundary violation **silently fails**: an empty array
  comes back, the promise does not reject.

Caveat on provenance: this is MDN, not `developer.chrome.com`, and MDN's primary
subject is Firefox. Chrome-labelled statements are explicit about it; the
grouping-adjacency statement is not labelled either way. Treat all four as
strong hypotheses to confirm on the bench, not as settled Chrome behaviour. If
they hold, that is worth recording as evidence in its own right, because it
means the observable behaviour was documented and the code did not account for
it.

---

## S1 — Tabs already belonging to a group

Predicted to be the one that forces an `ops.js` change, and the prediction
survives contact with the docs, for a reason the current design cannot see:
`ops.js` operates on `{ id, index, url, title, pinned }`. There is no
`groupId` in the tab shape, so no operation can reason about group membership
at all.

The hazard is not uniform across the four ops:

| Op | Moves tabs? | Group hazard |
| --- | --- | --- |
| Sort by domain | yes | absorption and eviction |
| Reverse | yes | absorption and eviction |
| Group by domain | yes, via `tabs.group` | dissolves source groups |
| Close duplicates | no | none, beyond a group emptying itself |

Dedupe is the only one that is structurally safe here.

### S1a — Ungrouped selection, anchor lands inside a group

Setup: strip is `[A(ungrouped), G:B, G:C, D(ungrouped)]` where `G` is a named
group. Select `B`'s left neighbour `A` and `D`. Sort by domain.

`anchorIndex` returns `A`'s index. The block is moved to that index, which puts
`D` between or adjacent to `G`'s members.

- **Prediction:** `D` is silently absorbed into group `G`. No error, no
  notification, the user's group has grown a member they did not add.
- **Falsifier:** `D` lands ungrouped, or `G` splits.

Observed:

Verdict:

### S1b — Selection is entirely inside one group

Setup: group `G` holds four tabs across two domains. Select all four. Sort.

- **Prediction:** works, order changes within the group, membership intact —
  the block never leaves `G`'s index range.
- **Falsifier:** anything leaves the group.

Observed:

Verdict:

### S1c — Selection straddles a group boundary

Setup: strip is `[G:A, G:B, C, D]`. Select `B`, `C`, `D`. Reverse.

- **Prediction:** the compaction pulls `C` and `D` into `G`'s range or evicts
  `B` from `G`, depending on where the anchor lands. Either way membership
  changes without the user asking.
- **Falsifier:** membership unchanged.

Observed:

Verdict:

### S1d — Group by domain over already-grouped tabs

Setup: group `G` holds three same-domain tabs. Select them. Group by domain.

- **Prediction:** `tabs.group` moves them into a new group; `G` is left empty
  and Chrome removes it. The user loses a named group and its colour, and the
  new group is titled by hostname rather than whatever they had called it.
- **Falsifier:** `G` survives, or the call rejects.

Observed:

Verdict:

### Likely remedy, if S1a/S1c/S1d falsify as predicted

Add `groupId` to the tab shape `ops.js` accepts, and give the pure layer a way
to say "this selection is not safe to move as a block." The cheapest version
that preserves current semantics is to mirror the `pinned` rule inside
`resolveSelection` — exclude grouped tabs from move-type ops — but that is a
blunt instrument and makes the extension useless on a heavily grouped strip.
The alternative is to partition the selection by `groupId` and move each
partition within its own range, which is more code and needs its own checks.
Worth deciding *after* the observations, not before.

Whichever way it goes, S1d is arguably a documentation fix rather than a code
fix. See the SCOPE.md correction below.

---

## S2 — Split view (Chrome 151)

Setup: put two tabs into a split view. Select both plus a third ordinary tab.
Sort by domain, in a case where the sort separates the two split tabs.

- **Prediction:** the split view is destroyed. MDN states this is Chrome's
  behaviour both when only one split tab moves and when both move but end up
  non-adjacent. No error surfaces.
- **Falsifier:** the split survives, or the call rejects.

Also worth one cheap observation while the split is set up: what `index` values
the two split tabs report, and whether `tabs.query({ highlighted: true })`
returns both when only the split is focused. If a split reports as one
highlighted tab, the `tabs.length < 2` early return in `background.js` fires and
the whole menu becomes a silent no-op on a split-only selection.

Observed:

Verdict:

---

## S3 — Pinned tabs and anchor legality

Setup: three pinned tabs at the head of the strip, then a mixed selection of
pinned and unpinned. Sort.

`resolveSelection` drops pinned tabs, so every surviving tab has an index at or
after the pinned block, and `anchorIndex` cannot produce an illegal target. The
prediction is that this is already correct.

- **Prediction:** sort succeeds, pinned tabs untouched, no move crosses the
  boundary.
- **Falsifier:** any pinned tab moves, or the move silently no-ops.

Observed:

Verdict:

### S3b — The silent-failure gap this exposes

Regardless of how S3 lands, there is a gap worth recording. The error path in
`background.js` catches rejections. MDN documents that a pinned-boundary
violation in `tabs.move` **does not reject** — it resolves with an empty array.
So this entire class of failure is invisible to the `try/catch` and to the
notification.

`ops.js` should keep it from ever happening, but "should" is exactly the sort of
claim that wants a tripwire behind it:

```js
const moved = await chrome.tabs.move(ids, { index: anchor, windowId });
if (moved.length !== ids.length) throw new Error(
  `moved ${moved.length}/${ids.length} tabs`
);
```

Two things to note about that snippet. It turns a silent partial into something
the existing notification path already handles. And it passes `windowId`
explicitly — see S4.

Observed:

Verdict:

---

## S4 — Selection spanning multiple windows

Chrome's tab strip does not allow multi-select across windows, so the honest
prediction is that this scenario cannot be constructed by hand and degrades to
nothing. `highlighted` is per-window and `selectedTabs` filters by
`clickedTab.windowId` on top of that, which is belt and braces.

Setup: two windows, a multi-tab selection in each, right-click in window one.

- **Prediction:** only window one's tabs are touched. Window two is inert.
- **Falsifier:** any tab in window two moves or closes.

Observed:

Verdict:

### S4b — The omitted `windowId` on `tabs.move`

Separate from the scenario, and worth resolving during this pass.
`background.js` calls `chrome.tabs.move(ids, { index: anchor })` with no
`windowId`. MDN documents these as *different* code paths: with `windowId`, the
first tab goes to `index` and the rest follow in order; without it, each tab is
moved to `index` in its current window — which read literally would stack them
all at the same target and produce a reversed block.

Sort was verified working by hand, so Chrome evidently advances the index either
way and MDN's wording is Firefox-centric. That makes this a hardening item, not
a bug. But the consecutive-placement semantic is the one actually wanted, it is
the one that is documented, and naming the window costs nothing:

```js
await chrome.tabs.move(ids, { index: anchor, windowId: clickedTab.windowId });
```

`selectedTabs` already has `clickedTab.windowId` in hand; `apply` would need it
threaded through. Confirm the current behaviour is unchanged after the edit —
that is the whole test.

Observed:

Verdict:

---

## S5 — The error and notification path

The path has never been triggered, so it has never been shown to work. Two ways
in.

### S5a — Forced rejection

Easiest reliable trigger: invalidate a tab id between the query and the move.
Add a temporary `await chrome.tabs.remove(tabs[0].id)` immediately before the
`apply` call, or call `chrome.tabs.move` with a fabricated id such as `999999`
from the service worker console. Either should reject with "No tab with id".

- **Prediction:** the `catch` fires, `console.error` carries the tag
  `[tabwright]`, and a basic notification renders with the icon resolving from
  `icons/icon48.png`.
- **Falsifier:** notification does not appear. Most likely causes, in order —
  the relative `iconUrl` not resolving from a service worker context, the OS
  notification permission not granted to Chrome in macOS settings, or
  `chrome.notifications` being undefined and the `?.` swallowing it into a
  no-op.

Observed:

Verdict:

### S5b — The message itself

Whatever the outcome of S5a, read the string that appears:

> Could not complete "group-by-domain". See the service worker console.

That interpolates `info.menuItemId`, which is an internal identifier. A user
sees `group-by-domain`, not "Group selected by domain". And "see the service
worker console" is an instruction almost no user of a shipped extension can act
on — it is a developer message wearing a user message's clothes. Fine for the
gate. Not fine for a store listing, and cheap to fix by mapping the id back
through the `MENU` array's `title`.

Observed:

Verdict:

---

## Correction owed to SCOPE.md

`docs/SCOPE.md`, under "Excluded by design", currently reads:

> **Grouping does not move tabs.** Groups form around existing positions rather
> than pulling members together, so a non-member tab can end up between two
> groups. Chrome's built-in "Add Tabs to New Group" does move them. Leaving tabs
> in place is the less destructive of the two [...]

If the S1 predictions hold, this is not a design decision that was made — it is
a description of behaviour that does not happen. Chrome tab groups are
contiguous by construction, and `tabs.group` moves whatever it must to satisfy
that. The stated rationale then argues for a property the extension does not
have, and claims a restraint relative to Chrome's built-in behaviour that is not
actually a difference.

The hand-verification note — "group creates labelled groups and skips
singletons" — is consistent with this. Groups formed from an already-adjacent
selection look identical under both models. The distinguishing case is a
selection with a non-member tab sitting between two members, which is precisely
what S1 sets up.

This wants confirming before the paragraph is rewritten, since the whole point
of the entry is that it is a claim about what the extension does. But it should
not survive to a tag unexamined, and if it falls it is a finding: a design
rationale that was never true, caught by a scenario that had not been run.

---

## Gate criteria

Tag `v0.1.0` when every scenario above is CONFIRMED or FALSIFIED-and-triaged,
selftest is green at whatever count the additions bring it to, and SCOPE.md's
"Not yet verified" section has been emptied into "Verified by hand" or into
findings.

Store submission remains a separate decision. Nothing in this document bears on
the `"tabs"` permission listing copy.
