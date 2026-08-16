import {
  resolveSelection,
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

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU) {
      chrome.contextMenus.create({ ...item, contexts: ["tab"] });
    }
  });
});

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

async function apply(menuItemId, tabs) {
  const anchor = anchorIndex(tabs);

  switch (menuItemId) {
    case "sort-by-domain":
      await chrome.tabs.move(sortByDomain(tabs), { index: anchor });
      break;

    case "reverse":
      await chrome.tabs.move(reverseOrder(tabs), { index: anchor });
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

  try {
    await apply(info.menuItemId, tabs);
  } catch (err) {
    // A rejected chrome.tabs.* call in a service worker fails silently, leaving
    // the user with a menu item that appears to do nothing. Surface it.
    console.error(`[tabwright] ${info.menuItemId} failed:`, err);
    chrome.notifications?.create({
      type: "basic",
      iconUrl: "icons/icon48.png",
      title: "TabWright",
      message: `Could not complete "${info.menuItemId}". See the service worker console.`,
    });
  }
});
