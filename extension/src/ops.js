// Pure operations over tab-like objects. No chrome.* access, no side effects.
// Everything here takes plain objects of the shape:
//   { id, index, url, title, pinned }
// and returns plans that the service worker executes.

// Sorts after every real hostname. U+FFFF is a non-character, so no genuine
// hostname can collide with it.
export const NO_HOST = "\uffff";

// Note: new URL() resolves more than you'd expect. chrome://version yields
// "version" and chrome-extension://abc/ yields "abc" — these are real hostnames
// as far as URL parsing is concerned, and they sort alphabetically alongside
// http hosts. Only malformed input throws. about: and file: URLs parse fine but
// have an EMPTY hostname, which would otherwise sort ahead of everything.
export function domainOf(url) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return NO_HOST;
  }
  if (!host) return NO_HOST;
  return host.replace(/^www\./, "");
}

// Chrome's sentinel for "not in any group". Mirrors
// chrome.tabGroups.TAB_GROUP_ID_NONE, which this layer cannot reference because
// it does not touch chrome.*. A tab shape with no groupId at all is treated as
// ungrouped rather than as an error, so callers that predate the field still
// behave.
export const NO_GROUP = -1;

// Ids of selected tabs that already belong to a tab group.
//
// Measured on Chrome 151: moving a block that touches a group both reorders
// wrongly and evicts members from it, silently. See test/EVIDENCE.md, F-1 and
// F-2. Chrome enforces group contiguity during the move, which the plan built
// here cannot anticipate, so operations that move blocks refuse when this
// returns anything.
//
// Deliberately not folded into resolveSelection. Dedupe closes without moving
// and group-by-domain hands the whole problem to chrome.tabs.group, so both
// must still see grouped tabs. Only sort and reverse consult this.
export function groupedIds(tabs) {
  return tabs.filter((t) => (t.groupId ?? NO_GROUP) !== NO_GROUP).map((t) => t.id);
}

// Which tabs an operation should act on.
//
// Right-clicking a tab inside the selection acts on the whole selection;
// right-clicking outside it acts on that tab alone, matching how the rest of
// Chrome's tab strip menu behaves. Pinned tabs occupy a separate index range
// and moving across that boundary throws, so they are always excluded.
export function resolveSelection(highlighted, clickedTab) {
  if (!clickedTab) return [];
  const inSelection = highlighted.some((t) => t.id === clickedTab.id);
  const pool = inSelection ? highlighted : [clickedTab];
  return pool.filter((t) => !t.pinned);
}

// Leftmost index the moved block should start at.
export function anchorIndex(tabs) {
  if (tabs.length === 0) return null;
  return Math.min(...tabs.map((t) => t.index));
}

// Ordered tab ids for a domain sort. Ties broken by title so the result is
// deterministic regardless of the order the query returned them in.
export function sortByDomain(tabs) {
  return [...tabs]
    .sort(
      (a, b) =>
        domainOf(a.url).localeCompare(domainOf(b.url)) ||
        (a.title || "").localeCompare(b.title || "") ||
        a.id - b.id
    )
    .map((t) => t.id);
}

// Ordered tab ids for a reversal of current strip order. Sorts by index first
// rather than trusting query order.
export function reverseOrder(tabs) {
  return [...tabs].sort((a, b) => b.index - a.index).map((t) => t.id);
}

// Ids to close when collapsing duplicate URLs. Keeps the leftmost occurrence of
// each URL; everything to its right is redundant.
//
// Tabs whose URL is unknown are never closed. chrome.tabs.Tab.url is optional
// and is an empty string on a tab that has not committed a navigation, so two
// unknowns are not two duplicates -- they are two tabs this extension has no
// information about. Closing is the one irreversible operation here, so the
// invariant is that nothing is closed unless both URLs are known and exactly
// equal.
//
// pendingUrl is deliberately not consulted. A pending navigation is a
// prediction, and acting on it would mean closing a tab for what it is about
// to become rather than for what it is.
export function duplicateIds(tabs) {
  const seen = new Set();
  const doomed = [];
  for (const t of [...tabs].sort((a, b) => a.index - b.index)) {
    if (!t.url) continue;
    if (seen.has(t.url)) doomed.push(t.id);
    else seen.add(t.url);
  }
  return doomed;
}

// Groups to create, as [{ domain, tabIds }]. A group of one is just a labelled
// tab, so single-member domains are skipped. Tabs with no usable hostname are
// never grouped -- lumping about:blank in with file:// URLs under one heading
// would be inventing a relationship that isn't there.
export function groupByDomain(tabs) {
  const byDomain = new Map();
  for (const t of [...tabs].sort((a, b) => a.index - b.index)) {
    const d = domainOf(t.url);
    if (d === NO_HOST) continue;
    if (!byDomain.has(d)) byDomain.set(d, []);
    byDomain.get(d).push(t.id);
  }
  return [...byDomain]
    .filter(([, ids]) => ids.length >= 2)
    .map(([domain, tabIds]) => ({ domain, tabIds }));
}
