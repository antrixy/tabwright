// Glue-layer selftest. Run: node test/gluetest.js
//
// selftest.js covers ops.js, which is pure and easy to test. This covers
// background.js, which is not: it is where every chrome.* call lives, and
// where both defects found in review turned out to be. A fake `chrome` global
// is enough — no browser, no framework, no dependencies.
//
// The listener is captured at import time and invoked directly, so each
// scenario is "given this chrome, what does one menu click do".

let checks = 0;
const failures = [];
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

function ok(cond, label) {
  checks++;
  if (!cond) failures.push(`${group} :: ${label}`);
}

// A tab strip. groupId -1 means ungrouped, matching Chrome.
const strip = (...specs) =>
  specs.map((s, i) => ({
    id: s.id ?? 100 + i,
    index: s.index ?? i,
    url: s.url ?? "https://example.com/",
    title: s.title ?? "",
    pinned: s.pinned ?? false,
    windowId: 1,
    groupId: s.groupId ?? -1,
  }));

// Builds a fake chrome and records every call made against it. `overrides`
// replaces individual methods to inject failures.
function fakeChrome({ tabs = [], overrides = {} } = {}) {
  const calls = [];
  const notes = [];
  const record = (name) => (...args) => {
    calls.push({ name, args });
    return undefined;
  };

  const api = {
    runtime: { onInstalled: { addListener: record("runtime.onInstalled") } },
    contextMenus: {
      create: record("contextMenus.create"),
      removeAll: (cb) => cb && cb(),
      onClicked: {
        _listener: null,
        addListener(fn) {
          this._listener = fn;
        },
      },
    },
    tabs: {
      async query(q) {
        calls.push({ name: "tabs.query", args: [q] });
        return tabs.filter((t) => t.windowId === q.windowId);
      },
      async move(ids, props) {
        calls.push({ name: "tabs.move", args: [ids, props] });
        return ids.map((id) => ({ id }));
      },
      async remove(ids) {
        calls.push({ name: "tabs.remove", args: [ids] });
      },
      async group({ tabIds }) {
        calls.push({ name: "tabs.group", args: [tabIds] });
        return 900;
      },
    },
    tabGroups: {
      async update(id, props) {
        calls.push({ name: "tabGroups.update", args: [id, props] });
      },
    },
    notifications: {
      create(opts) {
        notes.push(opts.message);
        calls.push({ name: "notifications.create", args: [opts.message] });
      },
    },
  };

  for (const [path, fn] of Object.entries(overrides)) {
    const [ns, method] = path.split(".");
    api[ns][method] = fn;
  }

  return { api, calls, notes };
}

const named = (calls, name) => calls.filter((c) => c.name === name);

// Injected failures are meant to be logged, so console.error is captured
// rather than allowed to litter the output. What it caught is asserted on.
const logged = [];
const realError = console.error;
console.error = (...args) => logged.push(args.join(" "));

// Loads background.js against a fresh fake chrome and returns its listener.
async function load(fake) {
  globalThis.chrome = fake.api;
  logged.length = 0;
  // Cache-bust so each scenario gets a fresh module instance.
  await import(`../extension/background.js?t=${Math.random()}`);
  return fake.api.contextMenus.onClicked._listener;
}

const click = (id) => [{ menuItemId: id }, { id: 1, windowId: 1 }];

// ------------------------------------------------- query rejects (Finding 2)

describe("tabs.query rejection");
{
  const fake = fakeChrome({
    overrides: {
      "tabs.query": async () => {
        throw new Error("synthetic query failure");
      },
    },
  });
  const listener = await load(fake);
  let escaped = null;
  await listener(...click("sort-by-domain")).catch((e) => (escaped = e.message));

  eq(escaped, null, "rejection does not escape the listener");
  eq(named(fake.calls, "notifications.create").length, 1, "the user is told");
  ok(logged.some((l) => /\[tabwright\]/.test(l)), "and it reaches the console");
  ok(
    !/were not changed/.test(fake.notes[0] ?? ""),
    "message does not claim tabs were unchanged"
  );
}

// ------------------------------------------- partial move (Finding 1, part 1)

describe("tabs.move shortfall");
{
  const tabs = strip(
    { id: 1, url: "https://b.com/" },
    { id: 2, url: "https://a.com/" }
  );
  const fake = fakeChrome({
    tabs,
    overrides: {
      // Chrome moved one tab, then stopped. Documented behaviour for a
      // pinned-boundary violation: resolves short rather than rejecting.
      "tabs.move": async (ids, props) => [{ id: ids[0] }],
    },
  });
  const listener = await load(fake);
  await listener(...click("sort-by-domain"));

  eq(fake.notes.length, 1, "shortfall is surfaced");
  ok(
    !/were not changed/.test(fake.notes[0] ?? ""),
    "does not claim rollback after a partial move"
  );
}

// ------------------------------------ partial grouping (Finding 1, part 2)

describe("grouping partial failure");
{
  const tabs = strip(
    { id: 1, url: "https://a.com/1" },
    { id: 2, url: "https://a.com/2" },
    { id: 3, url: "https://b.com/1" },
    { id: 4, url: "https://b.com/2" }
  );
  let n = 0;
  const fake = fakeChrome({
    tabs,
    overrides: {
      "tabs.group": async ({ tabIds }) => {
        if (++n === 2) throw new Error("synthetic group failure");
        return 900;
      },
    },
  });
  const listener = await load(fake);
  await listener(...click("group-by-domain"));

  eq(n, 2, "the first group was created before the second failed");
  eq(fake.notes.length, 1, "failure is surfaced");
  ok(
    !/were not changed/.test(fake.notes[0] ?? ""),
    "does not claim rollback when one group already exists"
  );
}

// --------------------------------------------------------- refusal is real

describe("grouped selection refusal");
for (const op of ["sort-by-domain", "reverse"]) {
  const tabs = strip(
    { id: 1, url: "https://b.com/", groupId: -1 },
    { id: 2, url: "https://a.com/", groupId: 77 }
  );
  const fake = fakeChrome({ tabs });
  const listener = await load(fake);
  await listener(...click(op));

  eq(named(fake.calls, "tabs.move").length, 0, `${op} performs no move`);
  eq(fake.notes.length, 1, `${op} tells the user why`);
  ok(/skipped/.test(fake.notes[0] ?? ""), `${op} says it was skipped`);
}

describe("refusal stays narrow");
{
  const tabs = strip(
    { id: 1, url: "https://a.com/", groupId: 77 },
    { id: 2, url: "https://a.com/", groupId: -1 }
  );
  const fake = fakeChrome({ tabs });
  const listener = await load(fake);
  await listener(...click("dedupe"));

  eq(named(fake.calls, "tabs.remove").length, 1, "dedupe still runs on a grouped selection");
  eq(named(fake.calls, "tabs.remove")[0].args[0], [2], "closes exactly the planned id");
  eq(fake.notes.length, 0, "no refusal notification");
}
{
  const tabs = strip(
    { id: 1, url: "https://a.com/1", groupId: 77 },
    { id: 2, url: "https://a.com/2", groupId: -1 }
  );
  const fake = fakeChrome({ tabs });
  const listener = await load(fake);
  await listener(...click("group-by-domain"));

  eq(named(fake.calls, "tabs.group").length, 1, "group-by-domain still runs");
  eq(fake.notes.length, 0, "no refusal notification");
}

// --------------------------------------------------- the ordinary happy path

describe("happy path");
{
  const tabs = strip(
    { id: 1, index: 0, url: "https://c.com/" },
    { id: 2, index: 1, url: "https://a.com/" },
    { id: 3, index: 2, url: "https://b.com/" }
  );
  const fake = fakeChrome({ tabs });
  const listener = await load(fake);
  await listener(...click("sort-by-domain"));

  const mv = named(fake.calls, "tabs.move")[0];
  eq(mv.args[0], [2, 3, 1], "moves ids in sorted order");
  eq(mv.args[1], { index: 0, windowId: 1 }, "anchors at the leftmost selected index");
  eq(fake.notes.length, 0, "no notification on success");
}

describe("selection too small");
{
  const tabs = strip({ id: 1 });
  const fake = fakeChrome({ tabs });
  const listener = await load(fake);
  await listener(...click("sort-by-domain"));

  eq(named(fake.calls, "tabs.move").length, 0, "a single tab is a no-op");
}

// ------------------------------------------------------------------ report

console.error = realError;
for (const f of failures) console.error("FAIL  " + f);
console.log(
  `\n${checks - failures.length}/${checks} glue checks passed` +
    (failures.length ? ` (${failures.length} FAILED)` : "")
);
process.exit(failures.length ? 1 : 0);
