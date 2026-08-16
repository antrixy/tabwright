# Evidence — S1, grouped tabs

Session record for the first gate scenario. Raw before/after states, what they
support, and two incidents in the procedure itself.

## Rig

Chrome 151.0.7922.138 (arm64), macOS 26.5.2. TabWright loaded unpacked, id
`lmjlamlkbhpmbhnccjhhibefjbhkcmea`, build identity confirmed mid-session by
fetching `background.js` from `chrome.runtime.getURL` and reading its tail.

**Profile: main, not `tw-test`.** HeaderWright 0.1.4 installed alongside (two
entries, one disabled). Test tabs were in their own window, five tabs, isolated
from the working set. Noted because it is load-bearing if anything here is
contested later.

Snapshots taken with:

```js
(await chrome.tabs.query({}))
  .map(({ index, url, groupId }) => ({ index, url: url.slice(0, 40), groupId }))
```

Group `Test`, id `1566453123`, colour green.

Note `neverssl.com` redirects to `oldbrightsublimesunrise.neverssl.com`, so its
sort key is that full hostname, not `neverssl.com`. It still sorts after
`example.com` and before `wikipedia.org`, so no prediction changed.

## Run 1 — ungrouped tab moved to a group's leading edge

Selection: `chrome://extensions`, `example.com`, `neverssl` (the Extensions tab
was included unintentionally; it makes this a three-tab sort rather than two,
and re-confirms `chrome://` sorting on the committed build).

Before:

```
0  chrome://extensions/   -1
1  example.com            -1
2  wikipedia.org          1566453123
3  iana.org               1566453123
4  neverssl               -1
```

After:

```
0  example.com            -1
1  chrome://extensions/   -1
2  neverssl               -1
3  wikipedia.org          1566453123
4  iana.org               1566453123
```

Order is exactly what `sortByDomain` requested: `example.com` < `extensions` <
`oldbrightsublimesunrise.neverssl.com`. Anchor 0, block landed 0–2.

`neverssl` moved 4 → 2, which is the group's former leading edge, and was **not
absorbed**. The group shifted right intact, both members retaining membership.

## Run 2 — selection straddling the group

Selection: `neverssl`, `wikipedia`, `iana`. Two of the three are group members.

Before: the post-run-1 state above.

Requested order from `sortByDomain`, anchor 2:

```
2  iana.org
3  neverssl
4  wikipedia.org
```

After:

```
0  example.com            -1
1  chrome://extensions/   -1
2  iana.org               -1
3  wikipedia.org          1566453123
4  neverssl               -1
```

Strip agreed: IANA outside the band, `Test` wrapping Wikipedia alone, NeverSSL
last.

Two things happened, and the first is the more serious.

**F-1 — the sort produced the wrong order.** Positions 3 and 4 are swapped
against the request. `neverssl` was asked for index 3 and ended at 4. This is
the first observed case of TabWright's output not matching its own plan.

**F-2 — a group member was evicted.** IANA left the group and did not return.
`Test` went from two members to one. No error, no notification, no rejection —
`apply` completed normally.

The plausible mechanism, unconfirmed: placing `neverssl` at index 3 would have
put an ungrouped tab between two members of `1566453123`. Chrome resolved the
contiguity violation by evicting IANA and reordering, rather than by absorbing
`neverssl`. That is a guess at the *why*; the *what* is directly observed.

## Run 3 — moving the sole remaining member

Selection: `example.com`, `wikipedia`. Wikipedia is at this point the only
member of `Test`.

Settled cold read afterwards, taken minutes later with nothing in flight:

```
0  example.com            -1
1  wikipedia.org          1566453123
2  chrome://extensions/   -1
3  iana.org               -1
4  neverssl               -1
```

Order correct. Wikipedia moved 3 → 1 and **kept** membership; the group band
moved with it. IANA still `-1`, confirming F-2 is durable rather than a
transient read.

Contiguity was trivially satisfiable here — a one-member group cannot be split.
So this does not show that grouped tabs survive moves in general, only that a
lone member does.

**F-3 — no absorption observed, in any run.** An ungrouped tab was placed at a
group's leading edge (run 1) and adjacent to a member (run 2) and never joined.
MDN's note that `tabs.move` places a tab into a group when it lands between
members does not reproduce here. The strict-interior case was not reachable:
attempting it is what triggered the eviction in run 2, and once IANA left there
were no longer two members to land between.

**F-4 — a single-member group persists** with title and colour intact. Confirmed
by `chrome.tabGroups.query({})` returning `{id: 1566453123, title: 'Test',
color: 'green', collapsed: false}` both before and after run 3. Chrome does not
collapse a group when it drops below two members. This is worse for the user
than a clean dissolve: the group looks healthy at a glance while having silently
lost a tab.

## Run 4 (S1d) — group-by-domain over an already-grouped tab

Run on the fixed build; `src/ops.js` confirmed to contain the `!t.url` guard
before starting. Fresh strip, new group `Test` id `522643057`, green.

Setup puts one `example.com` tab inside `Test` and the other outside it, with a
group member sitting between them:

```
0  chrome://extensions/   -1
1  example.com/           -1
2  iana.org/              522643057
3  example.com/about      522643057
4  wikipedia.org/         -1
```

Selection: `example.com/` and `example.com/about` only. `iana.org` is a group
member but was deliberately left unselected, so Chrome has to resolve
contiguity around a tab that was not part of the request. `groupByDomain`
buckets the two example tabs and skips nothing else, since only one domain
appears twice.

After:

```
0  chrome://extensions/   -1
1  example.com/           936065023
2  example.com/about      936065023
3  iana.org/              522643057
4  wikipedia.org/         -1
```

Groups after: `{522643057, 'Test', green}` and `{936065023, 'example.com',
grey}`. Strip agreed — the new band, then `Test` wrapping IANA alone.

**F-5 — `tabs.group` moves tabs.** `example.com/about` went from index 3 to
index 2. Nothing in TabWright asked for a move; `apply` calls only
`chrome.tabs.group` and `chrome.tabGroups.update` for this operation. Chrome
repositioned the tab to make the new group contiguous.

This is the behaviour MDN describes and that an external review traced to
`TabStripModel` / `AddToNewGroup` in Chromium. It is now measured on 151 rather
than inferred, and it is the direct falsifier for the SCOPE.md claim — see
below.

**F-6 — grouping silently shrinks an existing group.** `Test` went from two
members to one. Same user-visible damage as F-2, reached through a different
call. Taken with F-4, the user is left with a named group that has quietly lost
a tab and still looks healthy.

**Non-finding worth recording:** IANA was not absorbed into the new group,
despite sitting between the two example tabs before the move. Chrome resolved
the contiguity requirement by moving the grouped tab out rather than by pulling
the bystander in. Consistent with F-3, now observed from the `tabs.group` side
as well as the `tabs.move` side. No absorption has been seen in any run of this
gate.

## Runs 5–8 — the refusal policy and S5

Run against the build carrying `groupedIds`, the `MOVES` refusal, the `TITLES`
map, and the `move()` shortfall tripwire. Build confirmed by fetching
`src/ops.js` and checking for `groupedIds` before starting.

Strip carried three groups by this point: `Test` (`522643057`, green, holding
`iana.org`), `example.com` (`936065023`, grey), and later `wikipedia.org`
(`1873779409`, blue).

### Run 5 — sort refuses

Selection of three tabs, one of them grouped. Nothing moved. Notification
rendered:

> "Sort selected by domain" skipped: 1 of 3 selected tabs are in a tab group.
> Moving them would change which group they belong to. Ungroup the…

**S5 passes.** The notification path works from a service worker with a
relative `iconUrl`, `chrome.notifications.getPermissionLevel` returns `granted`,
and `create` returns an id with no `lastError`. The operation name is the
user-facing title rather than `sort-by-domain`, and the counts are real.

**F-7 — the message was truncated by the OS.** macOS cut it at "Ungroup the…",
so the user saw the diagnosis and not the remedy. Notification is the only
channel a refusal has, which makes this a real defect rather than cosmetics.
Message rewritten to put the action first and drop the explanation, now 113
characters:

> "Reverse selected order" skipped — 2 of 3 tabs are in a group. Ungroup them
> first, or select only ungrouped tabs.

The reasoning moved to README.

Worth recording about the rig: banners are Temporary on this machine and
auto-dismiss, and Notification Center collapses multiple entries under a single
"Google Chrome" heading. Two separate false negatives came from that during this
run — the notification had fired both times. Expand the Chrome group before
concluding anything did not happen.

### Run 6 — group-by-domain still proceeds

Two ungrouped `wikipedia.org` tabs plus one grouped `example.com` tab selected.
Group by domain ran without refusing. New blue group `1873779409` titled
`wikipedia.org` created with both Wikipedia tabs; `example.com` and `Test` both
intact. The Wikipedia tab at index 5 moved to index 2 — F-5 again, on the new
build.

Note `example.com` kept both members here, unlike `Test` in run 4. That bounds
F-6: grouping shrinks a source group only when it pulls a member out of it, not
merely because a group exists in the selection.

### Run 7 — dedupe still proceeds

**Read narrowly.** This run had the grouped copy as the *leftmost* duplicate,
so it survived and the ungrouped copy closed. That was the arrangement, not an
invariant. `duplicateIds` never reads `groupId`; reverse the layout and it
closes the grouped tab, shrinking the group. Verified directly:

```
[a.com ungrouped @0, a.com grouped @1]  ->  closes the grouped tab
[a.com grouped @0, a.com ungrouped @1]  ->  closes the ungrouped tab
```

Documentation that said dedupe "leaves grouped tabs alone" generalised from
this single layout and has been corrected.

Two tabs at identical `https://example.com/`, one inside group `936065023` and
one ungrouped at the end of the strip, plus `iana.org` from `Test` in the
selection. Dedupe ran without refusing. Seven tabs became six; the ungrouped
copy at index 6 closed and the grouped copy at index 3 survived, which is
`duplicateIds` keeping the leftmost by index. All three groups intact.

### Run 8 — reverse refuses

Selection of three tabs, two grouped. Strip unchanged, notification named
"Reverse selected order". Confirms the `TITLES` map covers both move operations
rather than only the one tested in run 5.

### What runs 6–8 establish

The refusal is correctly narrow. `MOVES` catches sort and reverse; group and
dedupe are untouched by it. A refusal leaking into either would have made the
extension markedly less useful on a grouped strip for no measured reason.

## Runs 9–10 (S2) — split view

Run after `v0.1.0` was tagged, so this documents behaviour of the released
build rather than gating it.

Chrome 151 exposes `splitViewId` on `Tab` objects. A split is **two ordinary
tabs** with adjacent indices sharing one `splitViewId`; ungrouped tabs read
`-1`, mirroring `groupId`. The tab strip draws a split as a single unit, but
the API does not — so `ops.js` could detect one the same way `groupedIds`
detects a group.

Both panes are also returned by `tabs.query({highlighted: true})`, so a focused
split satisfies the `tabs.length < 2` guard on its own. A user with only a split
open can invoke an operation on both panes without having deliberately selected
anything.

### Run 9 — reversing a split with nothing else selected

Before: `github.com` @0, `new-tab-page` @1, both `splitViewId: 1808903376`.

After reverse:

```
0  chrome://new-tab-page/   1808903376
1  https://github.com/      1808903376
```

The panes swapped and the split survived, visually and in the data. This is the
behaviour MDN documents for Chrome: when both split tabs are specified and stay
adjacent, they swap within the split rather than breaking it.

### Run 10 — forcing a tab between the panes

A third tab (`example.com`) was added at the end and all three reversed, which
should have placed `example.com` between the two panes.

After:

```
0  https://example.com/     -1
1  https://github.com/      1808903376
2  chrome://new-tab-page/   1808903376
```

**F-8 — Chrome enforces split adjacency during a move, and rewrites the
arrangement to preserve it.** `example.com` was pushed to index 0 rather than
inserted between the panes. The split survived; both panes kept their
`splitViewId`; nothing was destroyed or evicted.

Structurally this is the same mechanism as tab groups, but the consequence is
much milder. In the group case a member was evicted and a group silently shrank
(F-2). Here the only cost is that the resulting strip does not match the order
`reverseOrder` computed — the F-1 symptom without the F-2 damage.

**No notification fired.** The `move()` shortfall tripwire compares how many
tabs Chrome reported moving against how many were requested; Chrome reported
all three. The tripwire catches count mismatches, not placement mismatches, so
this class is invisible to it — as it was for F-1. Detecting it would mean
re-querying after the move and comparing actual order against the plan. Worth
considering for a later version; not added now.

### Decision

**Split view does not get a refusal.** The two cases differ in what is at risk.
Refusing grouped selections prevents silent destruction of something the user
built. Refusing split selections would prevent nothing being destroyed — it
would block a deliberate two-tab arrangement to avoid an approximate ordering,
and Chrome's chosen arrangement (panes kept together) is very likely what the
user wanted anyway.

Documented in `docs/SCOPE.md` instead.

## What this means for the gate

All four operations have measured behaviour, and the policy that follows from it
is implemented and verified.

| Op | Measured on grouped tabs | Ships as |
| --- | --- | --- |
| Sort by domain | misorders (F-1), evicts (F-2) | refuses, notifies |
| Reverse | same exposure; both move blocks | refuses, notifies |
| Group by domain | moves tabs (F-5), shrinks source group (F-6) | proceeds, documented |
| Close duplicates | no move; closes a grouped tab if it is the later duplicate | proceeds |

The split is deliberate. F-1 and F-2 are the extension losing track of its own
plan — Chrome rewrites the move underneath it, so the strip does not match what
`sortByDomain` computed and a group silently loses a member. F-5 and F-6 are
Chrome doing its job: group contiguity is a platform invariant, and `tabs.group`
repositioning to satisfy it is correct behaviour that TabWright neither causes
nor can opt out of. The defect there was documentation, and it has been
corrected in `docs/SCOPE.md`.

Extending the refusal to group-by-domain would have made the extension useless
on a grouped strip to guard against something that is not a malfunction.

`groupedIds` in the pure layer carries the detection; `groupId` now travels in
the tab shape, threaded from `tabs.query` results that `background.js` was
already receiving and discarding.

Still unrun, accepted as gaps at v0.1.0: selection entirely inside one group
(refused today, though contiguity is satisfiable within a group's own range, so
this may be safe to allow later), pinned-tab anchor legality, cross-window
selection, split view, and a genuine `chrome.tabs.*` rejection. The last shares
its notification mechanism with the refusal path, which runs 5 and 8 verify.

## Provenance of the released build

Everything above evidences this archive:

```
background.js    32eaa1d57f29e6440fd0f9aa546932106484df9b9cdc7cff5ae5189d7a97df04
ops.js           427b5baf4100b2a457e7ee56d83f10bbe0fa8b2b4265531892b70e60ec42ef81
manifest.json    99cff478a0497acad3613c0c1cbbbbb11780a54b07a8c4ed69898e054654d6a5
```

`ops.js` and `manifest.json` are unchanged since runs 5–8. `background.js` was
modified afterwards in response to review — the error boundary was widened to
cover `tabs.query`, and the failure message stopped claiming a rollback that
never happens. Both changes are covered by `test/gluetest.js`, which reproduces
each defect as a failure when reverted. Neither touches the paths runs 1–8
exercised.

Chrome 151.0.7922.138 (arm64), macOS 26.5.2, main profile.

## Incident 1 — build provenance

The session opened against a `background.js` of 106 lines. The committed file is
83. The loaded build carried `console.log` instrumentation at line 49 logging
`wild.test:8080` and `chrome://version` — the URLs from the hand-verification
session recorded in SCOPE.md.

Cause: the source directory had been deleted from Downloads while the extension
stayed loaded, so Chrome kept serving its cached copy.

Consequence at the time: SCOPE.md's three "Verified by hand" entries had been
confirmed against source that no longer exists and cannot now be diffed.

**Resolved.** Runs 1 and 3 re-confirmed sort ordering, including across
`chrome://`, on committed code. Run 4 re-confirmed group-by-domain. Nothing in
the current SCOPE.md rests on the deleted build.

Note also that the line counts quoted above (106 loaded, 83 committed) describe
`background.js` as it stood mid-session. The released file is larger; it gained
the refusal policy, the `TITLES` map, the `move()` tripwire, and the widened
error boundary after this incident.

Reloaded from the working tree; identity re-confirmed by tail-reading the
fetched source rather than by line count.

## Incident 2 — a race that was not there

Mid-session I read `groupId: -1` on the wrong row of a snapshot, concluded that
`tabs.query` was returning stale membership immediately after `tabs.move`,
and withdrew F-2 as an artefact. It was not. The two oracles never disagreed;
a strip screenshot taken after run 3 was being compared against console output
from before it.

No settle-delay problem has been demonstrated. Every `groupId` recorded above
matched the strip at the time it was taken, and the run-2 result survived a cold
re-read minutes later.

Recorded because the failure mode is worth naming: a misread row produced a
plausible-sounding platform explanation, and the explanation then justified
discarding a real result. Cross-checking the strip against the console is what
caught it. Both oracles, every run, and note which moment each came from.
