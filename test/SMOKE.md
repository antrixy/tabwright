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

## S1 — Tabs already belonging to a group — RESOLVED

Run across four sessions. Results and raw states in
[EVIDENCE.md](EVIDENCE.md); this section records what the scenario turned out
to be, because the predictions it was written around were wrong in an
instructive way.

**The predictions were about absorption. The mechanism was eviction.**

S1a and S1c originally asked whether an ungrouped tab moved to a group's edge
or interior would be *pulled into* the group, following MDN's note on
`tabs.move`. Across every run, no absorption was ever observed — not at a
group's leading edge, not adjacent to a member, not with an unselected member
sitting between the moved tabs. What happens instead is the reverse: a **grouped
tab that moves gets evicted**, and the requested order is not honoured.

- **F-1** — sort produced an order different from the one `sortByDomain`
  computed. Requested `[iana, neverssl, wikipedia]` at anchor 2; the strip
  settled as `[iana, wikipedia, neverssl]`.
- **F-2** — `iana.org` left group `Test` and did not return. Two members became
  one. `apply` completed; nothing rejected.
- **F-4** — a single-member group persists with title and colour. Chrome does
  not dissolve a group below two members, so a group that has silently lost a
  tab still looks healthy.
- **F-5** — `tabs.group` repositions tabs to satisfy contiguity (S1d).
- **F-6** — grouping shrinks a source group when it pulls a member out — but
  only then. A group merely present in the selection is unaffected.

**The strict-interior case appears unreachable.** Constructing it is what
triggered the eviction, and once a member had left there were no longer two
members to land between. Recorded as a limit of the scenario rather than an
untested gap.

### What shipped

Sort and reverse refuse a selection containing grouped tabs and say so;
`groupedIds` in `ops.js` carries the detection. Group-by-domain and dedupe
proceed. Runs 6–8 verify the refusal is that narrow.

### S1b — Selection entirely inside one group — NOT RUN

The one S1 case with no data. Contiguity is satisfiable within a group's own
range, so a block move that never leaves it may well be safe, and refusing it
is conservative. Run 3 is suggestive but not sufficient: a lone member kept its
membership through a move, which a one-member group makes trivial.

Setup: a group of four tabs across two domains, all four selected, sort.

- **Prediction:** order changes within the group, membership intact.
- **Falsifier:** anything leaves the group, or the order does not match
  `sortByDomain`.
- **If confirmed:** relax the refusal to allow selections wholly inside one
  group. That needs `groupedIds` to become a same-group check rather than an
  any-group check.

Observed:

Verdict:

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

### S3b — The silent-failure gap this exposes — ADDRESSED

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

### S4b — The omitted `windowId` on `tabs.move` — DONE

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

## S5 — The error and notification path — PARTLY DONE

The notification mechanism is verified: runs 5 and 8 rendered refusal messages
from a service worker with a relative `iconUrl`, `getPermissionLevel` returns
`granted`, and `create` returns an id with no `lastError`. S5b is fixed —
messages now carry the menu item's title rather than its id, and no longer
point users at the service worker console.

What remains untested is a genuine `chrome.tabs.*` rejection reaching the
`catch`. It shares the verified `notify()` path, so the risk is confined to
whether `apply` throws where expected.

**F-7, found while verifying this:** macOS truncated the original refusal
message at roughly two lines, cutting the remedy. The user saw what went wrong
and not what to do. Message rewritten to lead with the action, now 113
characters. Notification is the only channel a refusal has, which made this a
defect rather than polish.

Rig note: banners are Temporary on this machine and auto-dismiss, and
Notification Center collapses entries under a single "Google Chrome" heading.
Two false negatives came from that. Expand the group before concluding nothing
fired.

### The original S5 plan, for reference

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

## Correction owed to SCOPE.md — DONE

`docs/SCOPE.md` claimed grouping does not move tabs and that groups form around
existing positions. F-5 falsified it directly. The entry has been rewritten to
say the opposite, and it records that the earlier claim was never true rather
than deleting it quietly — the paragraph had been carrying a design rationale
for a property the extension never had.

## Gate criteria

Met for tagging `v0.1.0`:

- S1 resolved; the refusal policy it produced is implemented and verified
  (runs 5–8).
- Dedupe's destructive unknown-URL bug fixed and mutation-checked.
- Selftest green at 50, up from 38.
- `docs/SCOPE.md` corrected; `README.md` documents the refusal.
- The notification path verified end to end.

Accepted as gaps rather than blockers, recorded in SCOPE.md under **Not yet
verified**: S1b, S2 split view, S3 pinned anchor, S4 cross-window, and a
genuine rejection reaching the error path. None can change the refusal policy,
since every operation now has measured behaviour on grouped tabs.

Store submission remains a separate decision. Nothing here bears on the
`"tabs"` permission listing copy, which is still open.
