// Zero-dependency selftest. Run: node test/selftest.js
//
// Covers the pure layer only. Anything touching chrome.* is verified by hand in
// the test profile and tracked in SCOPE.md.

import {
  domainOf,
  NO_HOST,
  NO_GROUP,
  resolveSelection,
  groupedIds,
  anchorIndex,
  sortByDomain,
  reverseOrder,
  duplicateIds,
  groupByDomain,
} from "../extension/src/ops.js";

let checks = 0;
let failures = [];
let group = "";

const describe = (name) => {
  group = name;
};

function eq(actual, expected, label) {
  checks++;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) failures.push(`${group} :: ${label}\n    want ${e}\n    got  ${a}`);
}

// Terse tab factory. Index defaults to declaration order.
let seq = 0;
const tab = (props) => ({
  id: props.id ?? ++seq,
  index: props.index ?? seq,
  url: props.url ?? "https://example.com/",
  title: props.title ?? "",
  pinned: props.pinned ?? false,
  groupId: props.groupId ?? NO_GROUP,
});

// ---------------------------------------------------------------- domainOf

describe("domainOf");
eq(domainOf("http://wild.test:8080/"), "wild.test", "strips port");
eq(domainOf("https://www.example.com/x"), "example.com", "strips www.");
eq(domainOf("https://sub.wild.test:8080/"), "sub.wild.test", "keeps other subdomains");
eq(domainOf("https://ww2.example.com/"), "ww2.example.com", "does not overmatch www");
eq(domainOf("chrome://version"), "version", "chrome:// parses to a hostname");
eq(domainOf("chrome-extension://abc/p.html"), "abc", "extension urls parse");
eq(domainOf("about:blank"), NO_HOST, "empty hostname is not a domain");
eq(domainOf("file:///tmp/a.txt"), NO_HOST, "file urls have no host");
eq(domainOf("not a url"), NO_HOST, "malformed input");
eq(domainOf(""), NO_HOST, "empty string");
eq(domainOf(undefined), NO_HOST, "missing url");
checks++;
if (!(NO_HOST > "zzzzzzzz")) failures.push("domainOf :: NO_HOST must sort last");

// ---------------------------------------------------------- resolveSelection

describe("resolveSelection");
{
  const a = tab({ id: 1 }), b = tab({ id: 2 }), c = tab({ id: 3 });
  eq(
    resolveSelection([a, b], a).map((t) => t.id),
    [1, 2],
    "click inside selection acts on all"
  );
  eq(
    resolveSelection([a, b], c).map((t) => t.id),
    [3],
    "click outside selection acts on that tab only"
  );
  eq(resolveSelection([a, b], null).map((t) => t.id), [], "no clicked tab");
  eq(resolveSelection([], a).map((t) => t.id), [1], "empty highlight set");

  const pinned = tab({ id: 4, pinned: true });
  eq(
    resolveSelection([pinned, a], a).map((t) => t.id),
    [1],
    "pinned tabs excluded from selection"
  );
  eq(
    resolveSelection([pinned], pinned).map((t) => t.id),
    [],
    "pinned-only selection is empty"
  );
}

// -------------------------------------------------------------- anchorIndex

describe("anchorIndex");
eq(anchorIndex([tab({ index: 7 }), tab({ index: 3 }), tab({ index: 5 })]), 3, "min index");
eq(anchorIndex([]), null, "empty is null");
eq(anchorIndex([tab({ index: 0 })]), 0, "index zero is not falsy-dropped");

// ------------------------------------------------------------- sortByDomain

describe("sortByDomain");
{
  const tabs = [
    tab({ id: 10, index: 0, url: "http://wild.test:8080/" }),
    tab({ id: 11, index: 1, url: "chrome://version" }),
    tab({ id: 12, index: 2, url: "http://sub.wild.test:8080/" }),
  ];
  eq(sortByDomain(tabs), [12, 11, 10], "sub.wild.test < version < wild.test");
}
{
  // Observed in the browser: chrome://version lands between the two test hosts.
  const tabs = [
    tab({ id: 20, index: 0, url: "https://example.com/", title: "Beta" }),
    tab({ id: 21, index: 1, url: "https://example.com/", title: "Alpha" }),
  ];
  eq(sortByDomain(tabs), [21, 20], "same domain ties break on title");
}
{
  const tabs = [
    tab({ id: 31, index: 0, url: "https://example.com/", title: "Same" }),
    tab({ id: 30, index: 1, url: "https://example.com/", title: "Same" }),
  ];
  eq(sortByDomain(tabs), [30, 31], "identical domain and title break on id");
}
{
  const tabs = [
    tab({ id: 40, index: 0, url: "about:blank" }),
    tab({ id: 41, index: 1, url: "https://example.com/" }),
  ];
  eq(sortByDomain(tabs), [41, 40], "hostless tabs sort last, not first");
}
eq(sortByDomain([]), [], "empty");

// ------------------------------------------------------------- reverseOrder

describe("reverseOrder");
{
  const tabs = [
    tab({ id: 50, index: 2 }),
    tab({ id: 51, index: 0 }),
    tab({ id: 52, index: 1 }),
  ];
  eq(reverseOrder(tabs), [50, 52, 51], "reverses by index, not query order");
}
eq(reverseOrder([]), [], "empty");
eq(reverseOrder([tab({ id: 53 })]), [53], "single tab");

// -------------------------------------------------------------- groupedIds

describe("groupedIds");
checks++;
if (NO_GROUP !== -1) failures.push("groupedIds :: NO_GROUP must match Chrome's sentinel");
eq(groupedIds([]), [], "empty");
{
  const tabs = [
    tab({ id: 40, groupId: NO_GROUP }),
    tab({ id: 41, groupId: NO_GROUP }),
  ];
  eq(groupedIds(tabs), [], "all ungrouped");
}
{
  const tabs = [
    tab({ id: 42, groupId: NO_GROUP }),
    tab({ id: 43, groupId: 7 }),
    tab({ id: 44, groupId: 7 }),
  ];
  eq(groupedIds(tabs), [43, 44], "reports every grouped tab");
}
{
  const tabs = [tab({ id: 45, groupId: 7 }), tab({ id: 46, groupId: 9 })];
  eq(groupedIds(tabs), [45, 46], "different groups both count");
}
{
  // Tabs predating the groupId field are ungrouped, not errors.
  const tabs = [
    { id: 47, index: 0, url: "https://a.com/", title: "", pinned: false },
    { id: 48, index: 1, url: "https://b.com/", title: "", pinned: false },
  ];
  eq(groupedIds(tabs), [], "absent groupId is treated as ungrouped");
}
{
  // Group id 0 is a legal Chrome group id and must not be read as falsy.
  const tabs = [tab({ id: 49, groupId: 0 })];
  eq(groupedIds(tabs), [49], "group id 0 is a real group");
}

// ------------------------------------------------------------ duplicateIds
describe("duplicateIds");
{
  const tabs = [
    tab({ id: 60, index: 0, url: "https://a.com/" }),
    tab({ id: 61, index: 1, url: "https://b.com/" }),
    tab({ id: 62, index: 2, url: "https://a.com/" }),
    tab({ id: 63, index: 3, url: "https://a.com/" }),
  ];
  eq(duplicateIds(tabs), [62, 63], "keeps leftmost, closes the rest");
}
{
  // Query order must not decide which tab survives.
  const tabs = [
    tab({ id: 70, index: 5, url: "https://a.com/" }),
    tab({ id: 71, index: 1, url: "https://a.com/" }),
  ];
  eq(duplicateIds(tabs), [70], "leftmost by index survives regardless of order");
}
{
  const tabs = [
    tab({ id: 80, index: 0, url: "https://a.com/x" }),
    tab({ id: 81, index: 1, url: "https://a.com/y" }),
  ];
  eq(duplicateIds(tabs), [], "same host different path is not a duplicate");
}
// Unknown URLs. chrome.tabs.Tab.url is optional and empty until a navigation
// commits, so these are tabs nothing is known about -- never duplicates.
// The factory's ?? default would fill a missing url back in, so the absent
// case is built by hand.
{
  const tabs = [
    tab({ id: 82, index: 0, url: "" }),
    tab({ id: 83, index: 1, url: "" }),
  ];
  eq(duplicateIds(tabs), [], "two empty urls are not duplicates");
}
{
  const tabs = [
    { id: 84, index: 0, title: "", pinned: false },
    { id: 85, index: 1, title: "", pinned: false },
  ];
  eq(duplicateIds(tabs), [], "two absent urls are not duplicates");
}
{
  const tabs = [
    tab({ id: 86, index: 0, url: "" }),
    { id: 87, index: 1, title: "", pinned: false },
    tab({ id: 88, index: 2, url: "" }),
  ];
  eq(duplicateIds(tabs), [], "empty and absent do not collide with each other");
}
{
  const tabs = [
    tab({ id: 89, index: 0, url: "" }),
    tab({ id: 90, index: 1, url: "https://a.com/" }),
  ];
  eq(duplicateIds(tabs), [], "one unknown beside one known closes nothing");
}
{
  const tabs = [
    tab({ id: 91, index: 0, url: "https://a.com/" }),
    tab({ id: 92, index: 1, url: "" }),
    tab({ id: 93, index: 2, url: "https://a.com/" }),
  ];
  eq(duplicateIds(tabs), [93], "an unknown between two knowns does not shield them");
}
eq(duplicateIds([]), [], "empty");

// ------------------------------------------------------------ groupByDomain

describe("groupByDomain");
{
  const tabs = [
    tab({ id: 90, index: 0, url: "http://wild.test:8080/a" }),
    tab({ id: 91, index: 1, url: "http://sub.wild.test:8080/" }),
    tab({ id: 92, index: 2, url: "http://wild.test:8080/b" }),
    tab({ id: 93, index: 3, url: "chrome://version" }),
    tab({ id: 94, index: 4, url: "http://sub.wild.test:8080/x" }),
  ];
  eq(
    groupByDomain(tabs),
    [
      { domain: "wild.test", tabIds: [90, 92] },
      { domain: "sub.wild.test", tabIds: [91, 94] },
    ],
    "two groups, singleton chrome://version skipped"
  );
}
{
  const tabs = [
    tab({ id: 100, index: 0, url: "about:blank" }),
    tab({ id: 101, index: 1, url: "file:///tmp/a" }),
  ];
  eq(groupByDomain(tabs), [], "hostless tabs never group together");
}
{
  const tabs = [
    tab({ id: 110, index: 0, url: "https://www.example.com/" }),
    tab({ id: 111, index: 1, url: "https://example.com/" }),
  ];
  eq(
    groupByDomain(tabs),
    [{ domain: "example.com", tabIds: [110, 111] }],
    "www and bare host group together"
  );
}
eq(groupByDomain([]), [], "empty");
eq(groupByDomain([tab({ id: 120 })]), [], "single tab makes no group");

// ------------------------------------------------------------------ report

for (const f of failures) console.error("FAIL  " + f);
console.log(
  `\n${checks - failures.length}/${checks} checks passed` +
    (failures.length ? ` (${failures.length} FAILED)` : "")
);
process.exit(failures.length ? 1 : 0);
