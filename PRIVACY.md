# TabWright — Privacy Policy

Last updated: 16 August 2026

## Summary

TabWright does not collect, store, transmit, sell, or share any information. It
has no server, no analytics, no telemetry, and no accounts. Nothing leaves your
browser.

## What TabWright reads

When you click one of TabWright's four menu items, it reads the following
properties of the tabs you have selected, from Chrome's `chrome.tabs` API:

- the tab's URL
- the tab's title
- the tab's index, pinned state, and tab-group membership

These are read at the moment you invoke an operation and are used only to
compute that operation. Sorting and grouping by domain require the URL. Closing
duplicates requires comparing URLs. Titles break ties so that sorting is
deterministic.

The values are held in memory for the duration of the operation and then
discarded. TabWright does not write them anywhere.

## What TabWright does not do

- No data is sent anywhere. The extension makes no network requests of any
  kind — there is no `fetch`, `XMLHttpRequest`, or `WebSocket` in the shipped
  code.
- Nothing is stored. The extension does not use `chrome.storage`,
  `localStorage`, cookies, or any other persistence.
- No page content is read. There are no content scripts, no injected scripts,
  and no host permissions, so TabWright has no access to anything inside a web
  page.
- No analytics, no telemetry, no crash reporting, no advertising, no
  fingerprinting.
- Nothing is sold or shared with third parties, because nothing is collected in
  the first place.

## Permissions and why each is needed

| Permission | Why | What Chrome shows at install |
| --- | --- | --- |
| `tabs` | Reading tab URLs and titles, which sorting, grouping, and deduplication all require | "Read your browsing history" |
| `tabGroups` | Naming the groups the extension creates | "View and manage your tab groups" |
| `contextMenus` | Adding the menu items to the tab strip right-click menu | *(no warning)* |
| `notifications` | Telling you when an operation was refused or failed, instead of failing silently | "Display notifications" |

"Read your browsing history" is Chrome's standard phrasing for the `tabs`
permission. It is the strongest wording Chrome has for that permission, and it
covers the ability to read the URLs of your open tabs. TabWright does read those
URLs. It does not read your history database, and it does not retain, transmit,
or analyse anything it reads.

## Verifying this

TabWright is open source, dependency-free, and small — roughly 250 lines of
JavaScript across two files, with no build step, bundler, or minification. The
code that ships is the code in the repository.

<https://github.com/antrixy/tabwright>

## Changes

If a future version of TabWright collects or transmits anything, this policy
will be updated before that version is published, and the change will be
described in the release notes.

## Contact

Questions or concerns: open an issue at
<https://github.com/antrixy/tabwright/issues>
