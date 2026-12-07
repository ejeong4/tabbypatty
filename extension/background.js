// The toolbar icon and the Alt+Shift+T shortcut both open tabbypatty in the
// side panel, next to whatever page is open.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

const NO_GROUP = -1;

// Badge = loose tabs: open web pages that aren't pinned or in a tab group yet.
async function updateBadge() {
  const tabs = await chrome.tabs.query({});
  const loose = tabs.filter((t) => /^https?:/.test(t.url || t.pendingUrl || "") && !t.pinned && t.groupId === NO_GROUP).length;
  await chrome.action.setBadgeText({ text: loose ? String(loose) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#111111" });
  await chrome.action.setBadgeTextColor?.({ color: "#FFFFFF" });
  await chrome.action.setTitle({
    title: loose ? `tabbypatty.: ${loose} loose ${loose === 1 ? "tab" : "tabs"} (Alt+Shift+T)` : "tabbypatty. (Alt+Shift+T)",
  });
}

let timer = null;
const updateSoon = () => {
  clearTimeout(timer);
  timer = setTimeout(updateBadge, 300);
};

chrome.runtime.onInstalled.addListener(updateBadge);
chrome.runtime.onStartup.addListener(updateBadge);
chrome.tabs.onCreated.addListener(updateSoon);
chrome.tabs.onRemoved.addListener(updateSoon);
chrome.tabs.onUpdated.addListener((_, change) => {
  if (change.url || "groupId" in change || "pinned" in change) updateSoon();
});
