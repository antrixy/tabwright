import {
  resolveSelection,
  groupedIds,
  anchorIndex,
  sortByDomain,
  reverseOrder,
  duplicateIds,
  groupByDomain,
} from "./src/ops.js";

const MENU = [
  { id: "sort-by-domain", title: "Sort selected by domain" },
  { id: "group-by-domain", title: "Group selected by domain" },
  { id: "reverse", title: "Reverse selected order" },
  { id: "sep", type: "separator" },
  { id: "dedupe", title: "Close duplicate URLs in selection" },
];

// Menu ids are internal. Anything shown to a user says what they clicked.
const TITLES = Object.fromEntries(
  MENU.filter((m) => m.title).map((m) => [m.id, m.title])
);

// Operations that move a block of tabs. These refuse on grouped selections;
// see groupedIds in src/ops.js.
const MOVES = new Set(["sort-by-domain", "reverse"]);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU) {
      chrome.contextMenus.create({ ...item, contexts: ["tab"] });
    }
  });
});

function notify(message) {
  chrome.notifications?.create({
    type: "basic",
    iconUrl: "icons/icon48.png",
    title: "TabWright",
    message,
  });
}

// Chrome 150 added the "tab" context, which is menu placement only: the click
// carries no selection data (OnClickData is {editable, menuItemId, pageUrl}).
// The highlighted set has to be queried, as it always did.
async function selectedTabs(clickedTab) {
  const highlighted = await chrome.tabs.query({
    highlighted: true,
    windowId: clickedTab.windowId,
  });
  return resolveSelection(highlighted, clickedTab);
}

// chrome.tabs.move resolves with the tabs it actually moved. A pinned-boundary
// violation resolves with fewer than requested rather than rejecting, so the
// count is the only way that class of failure becomes visible.
async function move(ids, index, windowId) {
  const moved = await chrome.tabs.move(ids, { index, windowId });
  const count = Array.isArray(moved) ? moved.length : 1;
  if (count !== ids.length) {
    throw new Error(`moved ${count} of ${ids.length} tabs`);
  }
}

async function apply(menuItemId, tabs, windowId) {
  const anchor = anchorIndex(tabs);

  switch (menuItemId) {
    case "sort-by-domain":
      await move(sortByDomain(tabs), anchor, windowId);
      break;

    case "reverse":
      await move(reverseOrder(tabs), anchor, windowId);
      break;

    case "dedupe": {
      const doomed = duplicateIds(tabs);
      if (doomed.length) await chrome.tabs.remove(doomed);
      break;
    }

    case "group-by-domain":
      for (const { domain, tabIds } of groupByDomain(tabs)) {
        const groupId = await chrome.tabs.group({ tabIds });
        await chrome.tabGroups.update(groupId, { title: domain });
      }
      break;
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab) return;

  const tabs = await selectedTabs(tab);
  if (tabs.length < 2) return;

  const title = TITLES[info.menuItemId] ?? info.menuItemId;

  // Refuse rather than proceed. Chrome reorders and evicts to keep groups
  // contiguous during a move, so the resulting strip would not match the plan
  // and the user's groups would quietly lose members. See test/EVIDENCE.md.
  //
  // The message is short on purpose. macOS truncates a basic notification at
  // roughly two lines, so the remedy has to come before any explanation or the
  // user reads the diagnosis and nothing else. The reasoning lives in README.
  if (MOVES.has(info.menuItemId)) {
    const grouped = groupedIds(tabs);
    if (grouped.length) {
      notify(
        `"${title}" skipped — ${grouped.length} of ${tabs.length} tabs are in ` +
          `a group. Ungroup them first, or select only ungrouped tabs.`
      );
      return;
    }
  }

  try {
    await apply(info.menuItemId, tabs, tab.windowId);
  } catch (err) {
    // A rejected chrome.tabs.* call in a service worker fails silently, leaving
    // the user with a menu item that appears to do nothing. Surface it.
    console.error(`[tabwright] ${info.menuItemId} failed:`, err);
    notify(`"${title}" could not be completed. Your tabs were not changed.`);
  }
});
