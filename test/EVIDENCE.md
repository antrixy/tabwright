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

## What this means for the gate

All four operations now have data.

| Op | Behaviour on a selection touching grouped tabs |
| --- | --- |
| Sort by domain | misorders (F-1) and evicts (F-2) |
| Reverse | same exposure as sort; both move blocks |
| Group by domain | moves tabs (F-5) and shrinks the source group (F-6) |
| Close duplicates | no move, no group interaction — clean |

F-1 and F-2 are a shipping blocker, not a documentation fix. Sorting a selection
that includes grouped tabs can both reorder wrongly and dissolve the user's
groups a tab at a time, silently.

F-5 and F-6 are different in kind. Moving tabs to satisfy contiguity is Chrome
doing its job, not a defect — the defect is that SCOPE.md promises the opposite.
F-6's shrinkage is arguably inherent to grouping a tab that already belongs
somewhere else, and may be acceptable once documented. Neither needs a code fix
if the docs stop claiming otherwise.

So the policy question is narrower than it first looked: it is about sort and
reverse, not about all four operations. The conservative rule — refuse
structural ops when any selected tab is grouped — would cover F-1 and F-2 and
need not extend to group-by-domain.

`ops.js` cannot currently detect the condition because `groupId` is absent from
the tab shape it accepts. The baseline snapshot settles that it is already
present in `tabs.query` results, so this is threading a field `background.js`
receives and discards.

Still unrun: S1b (selection entirely inside one group), and the trailing-edge
placement case. Neither is expected to change the policy shape.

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
