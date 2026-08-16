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

## What this means for the gate

F-1 and F-2 together are a shipping blocker, not a documentation fix. Sorting a
selection that includes grouped tabs can both reorder wrongly and dissolve the
user's groups a tab at a time, silently. `ops.js` cannot currently detect the
condition because `groupId` is absent from the tab shape it accepts — though the
baseline snapshot settles that it is already present in `tabs.query` results, so
this is threading a field `background.js` receives and discards.

Reverse has the same exposure as sort; both move blocks. Dedupe does not move
and is unaffected.

Still unrun: S1b (selection entirely inside one group), S1d (group-by-domain
over already-grouped tabs), and the trailing-edge placement case.

## Incident 1 — build provenance

The session opened against a `background.js` of 106 lines. The committed file is
83. The loaded build carried `console.log` instrumentation at line 49 logging
`wild.test:8080` and `chrome://version` — the URLs from the hand-verification
session recorded in SCOPE.md.

Cause: the source directory had been deleted from Downloads while the extension
stayed loaded, so Chrome kept serving its cached copy.

Consequence: SCOPE.md's three "Verified by hand" entries were confirmed against
source that no longer exists and cannot now be diffed. Runs 1 and 3 here
re-confirm sort ordering, including across `chrome://`, on the committed build.
The group-by-domain entry remains unverified against committed code.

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
