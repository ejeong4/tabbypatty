import { suggestGroups, isPrivateTab, describeTab, GROUP_COLORS } from "./lib/groups.js";

const $ = (sel) => document.querySelector(sel);
const NO_GROUP = -1; // chrome.tabGroups.TAB_GROUP_ID_NONE

let settings = { anthropicKey: "", autoSuggest: true, addToSaved: true };

// ---------- small DOM helper (textContent only: titles come from the web) ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function show(id, visible = true) {
  $(id).hidden = !visible;
}

function banner(message) {
  $("#banner").textContent = message || "";
  show("#banner", Boolean(message));
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function favicon(tab) {
  return tab.favIconUrl && /^(https?|data):/.test(tab.favIconUrl)
    ? h("img", { class: "favicon", src: tab.favIconUrl, alt: "" })
    : h("span", { class: "favicon blank" });
}

function faviconRow(tabs, max = 8) {
  const seen = new Set();
  const unique = tabs.filter((t) => {
    const key = t.favIconUrl || t.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return h("span", { class: "favicons" },
    unique.slice(0, max).map(favicon),
    unique.length > max ? h("span", { class: "more" }, `+${unique.length - max}`) : null,
  );
}

function metaRows(rows) {
  return h("dl", { class: "kv" }, rows.filter(Boolean).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
}

function optionList(entries) {
  return h("ul", { class: "options" }, entries.map(([label, value, on]) =>
    h("li", { class: on ? "on" : "" }, h("span", {}, label), h("span", { class: "val" }, value))));
}

// A group, suggested or saved, is shown as the same square block.
function block({ key, title, note, tabs, caption, dashed, dim, kicker, onclick }) {
  return h("button", {
    class: `block${dashed ? " is-other" : ""}${dim ? " is-dim" : ""}`,
    "data-key": key,
    onclick,
    "aria-label": `${title}: ${caption}. Open for details.`,
  },
    h("span", { class: "frame" },
      h("span", { class: "frame-top" },
        kicker ? h("span", { class: "kicker" }, kicker) : null,
        h("span", { class: "quote" }, note || title),
      ),
      faviconRow(tabs),
    ),
    h("span", { class: "caption" }, h("b", {}, title), h("span", {}, caption)),
  );
}

function skeleton(n = 4) {
  return h("div", { class: "grid" }, Array.from({ length: n }, () => h("div", { class: "block skeleton", "aria-hidden": "true" },
    h("span", { class: "frame" }), h("span", { class: "caption" }, h("span", { class: "sk-line" })),
  )));
}

// ---------- pages ----------

const PAGES = ["groups", "saved", "settings"];
let page = "groups";

function setPage(next) {
  page = PAGES.includes(next) ? next : "groups";
  for (const p of PAGES) show(`#page-${p}`, p === page);
  for (const link of document.querySelectorAll(".nav a")) {
    if (link.dataset.page === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (location.hash !== `#${page}`) history.replaceState(null, "", `#${page}`);
  if (page === "groups") renderGroupsPage();
  if (page === "saved") renderSaved();
  window.scrollTo(0, 0);
}

// ---------- settings ----------

async function loadSettings() {
  const stored = (await chrome.storage.local.get("settings")).settings ?? {};
  settings = {
    anthropicKey: stored.anthropicKey ?? "",
    autoSuggest: stored.autoSuggest !== false,
    addToSaved: stored.addToSaved !== false,
  };
  $("#anthropicKey").value = settings.anthropicKey;
  $("#autoSuggest").checked = settings.autoSuggest;
  $("#addToSaved").checked = settings.addToSaved;
}

async function saveSettings() {
  settings = {
    anthropicKey: $("#anthropicKey").value.trim(),
    autoSuggest: $("#autoSuggest").checked,
    addToSaved: $("#addToSaved").checked,
  };
  await chrome.storage.local.set({ settings });
}

// ---------- suggested groups ----------

const ACTIONS = {
  keep: { label: "Keep open", help: "Grouped and labeled in your tab bar, and saved here." },
  park: { label: "Save and close", help: "The tabs close. Reopen them from Saved anytime." },
  ignore: { label: "Skip", help: "Leave these tabs as they are. Nothing is saved." },
  add: { label: "Add to group", help: "" },
};

function actionHelp(group, a) {
  if (a !== "add") return ACTIONS[a].help;
  return group.targetOpen
    ? `Moves these tabs into “${group.name}” in your tab bar.`
    : `These tabs close and are saved into “${group.name}”.`;
}

// Additions can only be added or skipped; new groups can be kept, closed or skipped.
const actionsFor = (group) => (group.addTo ? ["add", "ignore"] : ["keep", "park", "ignore"]);

let suggestion = { status: "idle" };

// Only loose tabs are grouped: not pinned, not already in a tab group, not private.
async function candidateTabs() {
  const web = (await chrome.tabs.query({})).filter((t) => /^https?:/.test(t.url || t.pendingUrl || ""));
  const pinned = web.filter((t) => t.pinned);
  const grouped = web.filter((t) => !t.pinned && t.groupId !== NO_GROUP);
  const loose = web.filter((t) => !t.pinned && t.groupId === NO_GROUP);
  return {
    all: web,
    send: loose.filter((t) => !isPrivateTab(t)),
    held: loose.filter(isPrivateTab),
    grouped,
    pinned,
  };
}

const signatureOf = (tabs) => tabs.map((t) => `${t.id}:${t.url}`).sort().join("|");

// Saved groups Claude may add to: every open one, plus the 20 most recent closed ones.
async function existingForClaude() {
  if (!settings.addToSaved) return [];
  const list = await getSaved();
  const states = [];
  for (const e of list) states.push({ e, open: await syncOpen(e) });
  await setSaved(list);
  const chosen = [...states.filter((s) => s.open), ...states.filter((s) => !s.open).slice(0, 20)];
  return chosen.map(({ e, open }, i) => ({
    id: `s${i + 1}`, savedId: e.id, name: e.name, note: (e.note || "").slice(0, 240), open, color: e.color,
  }));
}

async function suggest({ auto = false } = {}) {
  const { send } = await candidateTabs();
  if (send.length < 1) return renderSuggest();
  const existing = await existingForClaude();
  // A lone tab is only worth asking about when it might join a saved group.
  if (send.length < 2 && !existing.length) return renderSuggest();
  const signature = `${signatureOf(send)}#${existing.map((e) => `${e.savedId}:${e.name}`).join(",")}`;

  // Reopening tabbypatty with the same tabs reuses the last answer instead of asking again.
  const { lastSuggestion } = await chrome.storage.local.get("lastSuggestion");
  if (auto && lastSuggestion?.signature === signature) {
    suggestion = { status: "ready", ...lastSuggestion };
    return renderSuggest();
  }

  suggestion = { status: "loading", count: send.length };
  renderSuggest();
  try {
    const result = await suggestGroups(
      settings.anthropicKey,
      send.map(describeTab),
      existing.map(({ id, name, note, open }) => ({ id, name, note, open })),
    );
    const groups = result.groups.map((g, i) => {
      const target = existing.find((e) => e.id === g.existing_group_id);
      const base = { key: `g${i}`, reason: g.reason, evidence: g.evidence, confidence: g.confidence, tabIds: g.tab_ids };
      if (target) {
        return { ...base, addTo: target.savedId, targetOpen: target.open, name: target.name, color: target.color, action: "add" };
      }
      return {
        ...base,
        name: g.name,
        action: g.action === "park" ? "park" : g.action === "ignore" ? "ignore" : "keep",
        color: GROUP_COLORS.includes(g.color) ? g.color : "grey",
      };
    });
    const shared = existing.map((e) => e.name);
    suggestion = { status: "ready", groups, ungrouped: result.ungrouped, signature, shared };
    await chrome.storage.local.set({ lastSuggestion: { groups, ungrouped: result.ungrouped, signature, shared } });
  } catch (err) {
    console.error(err);
    suggestion = { status: "error", message: err.message || String(err) };
  }
  renderSuggest();
}

function moveTab(tabId, toKey) {
  for (const g of suggestion.groups) g.tabIds = g.tabIds.filter((id) => id !== tabId);
  suggestion.ungrouped = suggestion.ungrouped.filter((id) => id !== tabId);
  if (toKey === "none") suggestion.ungrouped.push(tabId);
  else suggestion.groups.find((g) => g.key === toKey).tabIds.push(tabId);
  renderSuggest();
  renderDrawer();
}

function confidenceWords(c) {
  if (c >= 0.85) return "Confident";
  if (c >= 0.65) return "Fairly sure";
  return "Not sure, worth a look";
}

function renderGroupsPage() {
  const firstRun = !settings.anthropicKey;
  show("#welcome", firstRun);
  show("#groupsHome", !firstRun);
  if (!firstRun) renderSuggest();
}

async function renderSuggest() {
  if (page !== "groups" || !settings.anthropicKey) return;
  // Don't redraw under someone who is typing in the drawer.
  if (drawer.key && document.activeElement?.closest(".drawer")) return;
  const box = $("#suggest");
  const { all, send, held, grouped } = await candidateTabs();
  const info = (status) => h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Info"),
    metaRows([
      ["Open tabs", all.length],
      ["Already in a tab group", grouped.length],
      held.length ? ["Left out as private", held.length] : null,
      status,
    ]));
  const privacy = privacyNote(send, held, suggestion.shared ?? []);

  if (suggestion.status === "loading") {
    box.replaceChildren(
      h("div", { class: "meta three overview" },
        info(["Status", "Grouping…"]),
        h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Claude"),
          h("p", {}, `Reading the titles of ${plural(suggestion.count, "tab")}. This takes a few seconds.`)),
        h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Privacy"), privacy),
      ),
      h("div", { class: "compact-meta" }, h("span", {}, `Grouping ${plural(suggestion.count, "tab")}…`)),
      skeleton(),
    );
    return;
  }

  if (suggestion.status !== "ready") {
    const enough = send.length >= 2 || (send.length === 1 && settings.addToSaved && (await getSaved()).length > 0);
    box.replaceChildren(
      h("div", { class: "meta three" },
        info(null),
        h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Group"),
          h("p", {}, enough
            ? "Claude suggests groups by what you're working on. Nothing changes until you apply."
            : "Not enough loose tabs to group. Tabs already in a tab group are left alone."),
          suggestion.status === "error" ? h("p", { class: "error" }, suggestion.message) : null,
          h("button", { class: "primary", disabled: !enough, onclick: () => suggest() },
            suggestion.status === "error" ? "Try again" : "Group my tabs"),
        ),
        h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Privacy"), privacy),
      ),
    );
    return;
  }

  const live = new Map(send.map((t) => [t.id, t]));
  const groups = suggestion.groups.filter((g) => g.tabIds.some((id) => live.has(id)));
  const ungrouped = suggestion.ungrouped.map((id) => live.get(id)).filter(Boolean);
  const count = (a) => groups.filter((g) => g.action === a).length;
  const c = { keep: count("keep"), park: count("park"), add: count("add"), ignore: count("ignore") };
  const addTabs = groups.filter((g) => g.action === "add").reduce((n, g) => n + g.tabIds.filter((id) => live.has(id)).length, 0);
  const anything = c.keep + c.park + c.add > 0;

  box.replaceChildren(
    h("div", { class: "meta three overview" },
      info(["Suggested groups", groups.length]),
      h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "When you apply"),
        optionList([
          ["Keep open", c.keep, c.keep > 0],
          ["Save and close", c.park, c.park > 0],
          ["Add to saved groups", c.add, c.add > 0],
          ["Skip", c.ignore, false],
        ]),
        h("button", { class: "chip small", onclick: () => suggest() }, "Regroup"),
      ),
      h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "How it works"),
        h("p", {}, "Open a group to rename it, add a note, move tabs or change what happens to it. Applied groups are saved."),
        privacy,
      ),
    ),
    h("div", { class: "compact-meta" },
      h("span", {}, `${plural(send.length, "loose tab")} · ${plural(groups.length, "group")}`),
      h("button", { class: "chip small", onclick: () => suggest() }, "Regroup"),
    ),
    h("div", { class: "grid" },
      groups.map((g) => {
        const tabs = g.tabIds.map((id) => live.get(id)).filter(Boolean);
        if (g.addTo) {
          return block({
            key: g.key, title: g.name, note: g.reason, tabs, dim: g.action === "ignore",
            kicker: `Adds to your saved group${g.targetOpen ? " (open)" : ""}`,
            caption: `+${plural(tabs.length, "tab")} · ${g.action === "add" ? "Add to group" : "Skip"}`,
            onclick: () => openDrawer({ kind: "suggested", key: g.key }),
          });
        }
        return block({
          key: g.key, title: g.name, note: g.reason, tabs, dim: g.action === "ignore",
          caption: `${plural(tabs.length, "tab")} · ${ACTIONS[g.action].label}`,
          onclick: () => openDrawer({ kind: "suggested", key: g.key }),
        });
      }),
      ungrouped.length
        ? block({
            key: "other", title: "Other tabs", tabs: ungrouped, dashed: true,
            note: "Tabs Claude didn't see a clear group for. They stay as they are.",
            caption: plural(ungrouped.length, "tab"),
            onclick: () => openDrawer({ kind: "suggested", key: "other" }),
          })
        : null,
    ),
    h("div", { class: "outcome" },
      h("span", {}, anything
        ? outcomeText(c, addTabs)
        : groups.length
          ? "Every group is set to Skip, so there's nothing to apply."
          : "No groups this time. The loose tabs left don't have much in common."),
      h("button", { class: "primary", disabled: !anything, onclick: applySuggestions }, "Apply"),
    ),
  );
}

function outcomeText(c, addTabs) {
  const parts = [];
  const total = c.keep + c.park;
  if (total) {
    const how = [];
    if (c.keep) how.push(`keep ${c.keep} open in your tab bar`);
    if (c.park) how.push(`close ${c.park}`);
    parts.push(`save ${plural(total, "new group")} (${how.join(", ")})`);
  }
  if (c.add) parts.push(`add ${plural(addTabs, "tab")} to ${plural(c.add, "saved group")}`);
  return `Apply will ${parts.join(" and ")}.`;
}

function privacyNote(send, held, shared = []) {
  return h("details", { class: "privacy" },
    h("summary", {}, "What Claude sees"),
    h("p", { class: "hint" }, `Titles and addresses of ${plural(send.length, "loose tab")}. Never sent: tabs already in a tab group, pinned tabs, and email, banking, payment, password, sign-in or incognito tabs${held.length ? ` (${held.length} left out)` : ""}.`),
    h("ul", {}, send.map(describeTab).map((d) => h("li", {}, h("b", {}, d.title || "(no title)"), " ", h("code", {}, d.url)))),
    settings.addToSaved
      ? h("p", { class: "hint" }, shared.length
          ? `Also the names and notes of ${plural(shared.length, "saved group")}, so new tabs can join them: ${shared.join(", ")}.`
          : "Also the names and notes of your open saved groups and the 20 most recent closed ones, so new tabs can join them.")
      : null,
  );
}

function homeNotice(text, onUndo) {
  $("#homeNotice").replaceChildren(h("span", {}, text), onUndo ? h("button", { class: "chip small", onclick: onUndo }, "Undo") : null);
  show("#homeNotice");
}

async function applySuggestions() {
  const live = new Map((await chrome.tabs.query({})).map((t) => [t.id, t]));
  const undo = [];
  const done = { keep: 0, park: 0, add: 0, addTabs: 0 };

  for (const g of suggestion.groups) {
    const tabs = g.tabIds.map((id) => live.get(id)).filter(Boolean);
    if (!tabs.length || g.action === "ignore") continue;
    try {
      if (g.action === "add") {
        undo.push(await addToSaved(g.addTo, tabs));
        done.add++;
        done.addTabs += tabs.length;
        continue;
      }
      const entry = newSaved(g, tabs);
      if (g.action === "keep") {
        entry.groupId = await groupTabs(tabs.map((t) => t.id), entry, tabs[0].windowId);
        done.keep++;
        undo.push(async () => {
          await chrome.tabs.ungroup(tabs.map((t) => t.id)).catch(() => {});
          await deleteSaved(entry.id);
        });
      } else {
        await closeTabs(tabs.map((t) => t.id));
        done.park++;
        undo.push(async () => {
          for (const t of entry.tabs) await chrome.tabs.create({ url: t.url, active: false });
          await deleteSaved(entry.id);
        });
      }
      await putSaved(entry);
    } catch (err) {
      console.error(err);
      banner(`Couldn't apply “${g.name}”: ${err.message}`);
    }
  }

  suggestion = { status: "idle" };
  await chrome.storage.local.remove("lastSuggestion");
  const parts = [];
  if (done.keep) parts.push(`${plural(done.keep, "group")} kept open`);
  if (done.park) parts.push(`${done.park} closed`);
  if (done.add) parts.push(`${plural(done.addTabs, "tab")} added to ${plural(done.add, "saved group")}`);
  if (parts.length) {
    homeNotice(`Done: ${parts.join(", ")}.`, async () => {
      for (const fn of undo) await fn();
      show("#homeNotice", false);
      renderSuggest();
    });
  }
  renderSuggest();
}

// Adds tabs to a saved group. Open group: the tabs join its Chrome tab group.
// Closed group: the tabs are saved into it and closed. Returns an undo function.
async function addToSaved(savedId, tabs) {
  const target = (await getSaved()).find((e) => e.id === savedId);
  if (!target) throw new Error("that saved group was deleted");
  const ids = tabs.map((t) => t.id);
  const refresh = async (change) => {
    const fresh = (await getSaved()).find((e) => e.id === savedId);
    if (!fresh) return;
    if (change) change(fresh);
    await syncOpen(fresh);
    await putSaved(fresh);
  };

  if (await syncOpen(target)) {
    await chrome.tabs.group({ tabIds: ids, groupId: target.groupId });
    await refresh();
    return async () => {
      await chrome.tabs.ungroup(ids).catch(() => {});
      await refresh();
    };
  }

  const added = tabs.map((t) => ({ title: t.title, url: t.url, favIconUrl: t.favIconUrl }));
  target.tabs = [...target.tabs, ...added];
  await putSaved(target);
  await closeTabs(ids);
  return async () => {
    for (const t of added) await chrome.tabs.create({ url: t.url, active: false });
    await refresh((fresh) => {
      fresh.tabs = fresh.tabs.filter((x) => !added.some((a) => a.url === x.url));
    });
  };
}

// ---------- saved groups ----------
// A saved group remembers its tabs. If it is open, it is also a Chrome tab group.

function newSaved(g, tabs) {
  return {
    id: crypto.randomUUID(),
    name: g.name,
    note: g.reason || "",
    evidence: g.evidence || "",
    color: g.color || "grey",
    savedAt: Date.now(),
    groupId: null,
    tabs: tabs.map((t) => ({ title: t.title, url: t.url, favIconUrl: t.favIconUrl })),
  };
}

async function getSaved() {
  const { saved, parked } = await chrome.storage.local.get(["saved", "parked"]);
  if (saved) return saved;
  // One-time migration from the earlier "parked" format.
  const migrated = (parked ?? []).map((p) => ({
    id: p.id, name: p.label || "Saved tabs", note: p.reason || "", evidence: "", color: "grey",
    savedAt: p.parkedAt, groupId: null, tabs: p.tabs,
  }));
  await chrome.storage.local.set({ saved: migrated });
  await chrome.storage.local.remove(["parked", "crate"]);
  return migrated;
}

async function setSaved(list) {
  await chrome.storage.local.set({ saved: list });
  $("#savedCount").textContent = list.length || "";
}

async function putSaved(entry) {
  const list = await getSaved();
  const i = list.findIndex((e) => e.id === entry.id);
  if (i === -1) list.unshift(entry);
  else list[i] = entry;
  await setSaved(list);
}

async function deleteSaved(id) {
  await setSaved((await getSaved()).filter((e) => e.id !== id));
}

async function groupTabs(tabIds, entry, windowId) {
  const groupId = await chrome.tabs.group({ tabIds, createProperties: windowId ? { windowId } : undefined });
  await chrome.tabGroups.update(groupId, { title: entry.name, color: entry.color, collapsed: false });
  return groupId;
}

async function closeTabs(ids) {
  for (const id of ids) {
    try {
      await chrome.tabs.remove(id);
    } catch {} // already closed
  }
}

// Find the live Chrome group for a saved entry, and refresh its tab list from it.
async function syncOpen(entry) {
  let group = null;
  if (entry.groupId != null) group = await chrome.tabGroups.get(entry.groupId).catch(() => null);
  if (!group) {
    // Group ids change when Chrome restarts; fall back to a group with the same name.
    [group] = await chrome.tabGroups.query({ title: entry.name }).catch(() => []);
  }
  if (!group) {
    entry.groupId = null;
    return false;
  }
  entry.groupId = group.id;
  const tabs = await chrome.tabs.query({ groupId: group.id });
  if (tabs.length) entry.tabs = tabs.map((t) => ({ title: t.title, url: t.url, favIconUrl: t.favIconUrl }));
  return true;
}

async function loadSavedWithState() {
  const list = await getSaved();
  const state = new Map();
  for (const entry of list) state.set(entry.id, await syncOpen(entry));
  await setSaved(list);
  return { list, state };
}

async function renderSaved() {
  if (page !== "saved") return;
  if (drawer.key && document.activeElement?.closest(".drawer")) return;
  const { list, state } = await loadSavedWithState();
  const openCount = list.filter((e) => state.get(e.id)).length;
  const tabCount = list.reduce((n, e) => n + e.tabs.length, 0);

  if (!list.length) {
    $("#savedBody").replaceChildren(
      h("div", { class: "meta three" },
        h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Info"), metaRows([["Saved groups", 0]])),
        h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Nothing saved yet"),
          h("p", {}, "When you apply groups, they're saved here, whether you keep them open or close them."),
          h("button", { class: "chip", onclick: () => setPage("groups") }, "Go to Groups")),
      ),
    );
    return;
  }

  $("#savedBody").replaceChildren(
    h("div", { class: "meta three overview" },
      h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Info"),
        metaRows([["Saved groups", list.length], ["Open in your tab bar", openCount], ["Tabs", tabCount]])),
      h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "Status"),
        optionList([["Open", openCount, openCount > 0], ["Closed", list.length - openCount, list.length - openCount > 0]])),
      h("div", { class: "meta-col" }, h("div", { class: "meta-label" }, "How it works"),
        h("p", {}, "Open groups stay in sync with your tab bar. Closed groups can be reopened as a tab group anytime.")),
    ),
    h("div", { class: "compact-meta" }, h("span", {}, `${plural(list.length, "group")} · ${openCount} open`)),
    h("div", { class: "grid" }, list.map((entry) => block({
      key: entry.id, title: entry.name, note: entry.note, tabs: entry.tabs,
      dim: !state.get(entry.id),
      caption: `${plural(entry.tabs.length, "tab")} · ${state.get(entry.id) ? "Open" : `Closed ${new Date(entry.savedAt).toLocaleDateString()}`}`,
      onclick: () => openDrawer({ kind: "saved", key: entry.id }),
    }))),
  );
}

async function reopenSaved(entry) {
  const win = await chrome.windows.getLastFocused().catch(() => null);
  const ids = [];
  for (const t of entry.tabs) ids.push((await chrome.tabs.create({ url: t.url, active: false, windowId: win?.id })).id);
  entry.groupId = await groupTabs(ids, entry, win?.id);
  await putSaved(entry);
}

async function closeSaved(entry) {
  await syncOpen(entry);
  if (entry.groupId != null) {
    const tabs = await chrome.tabs.query({ groupId: entry.groupId });
    await closeTabs(tabs.map((t) => t.id));
  }
  entry.groupId = null;
  await putSaved(entry);
}

async function focusSaved(entry) {
  const [tab] = await chrome.tabs.query({ groupId: entry.groupId });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }
}

// ---------- drawer (one for suggested and saved groups) ----------

const drawer = { kind: null, key: null };

function openDrawer({ kind, key }) {
  drawer.kind = kind;
  drawer.key = key;
  renderDrawer();
  show("#drawerScrim");
  show("#drawer");
  requestAnimationFrame(() => $("#drawer").classList.add("open"));
  setTimeout(() => $("#drawer .close")?.focus(), 50);
}

function closeDrawer() {
  if (!drawer.key) return;
  const key = drawer.key;
  drawer.kind = drawer.key = null;
  $("#drawer").classList.remove("open");
  show("#drawerScrim", false);
  show("#drawer", false);
  const refresh = page === "saved" ? renderSaved() : renderSuggest();
  refresh.then(() => document.querySelector(`.block[data-key="${key}"]`)?.focus());
}

function moveSelect(tab, currentKey) {
  return h("select", {
    class: "move",
    "aria-label": `Move “${tab.title}” to another group`,
    onchange: (e) => moveTab(tab.id, e.target.value),
  },
    h("option", { value: "", selected: true, disabled: true }, "Move to…"),
    suggestion.groups.filter((g) => g.key !== currentKey).map((g) => h("option", { value: g.key }, g.addTo ? `Add to ${g.name}` : g.name)),
    currentKey !== "none" ? h("option", { value: "none" }, "Other tabs") : null,
  );
}

function tabList(tabs, { key, movable }) {
  return h("ul", { class: "dtabs" }, tabs.map((t) => h("li", {},
    favicon(t),
    t.id != null
      ? h("button", { class: "link-like", title: "Show this tab", onclick: () => chrome.tabs.update(t.id, { active: true }).catch(() => {}) }, t.title || t.url)
      : h("a", { class: "link-like", href: t.url, target: "_blank" }, t.title || t.url),
    movable ? moveSelect(t, key) : null,
  )));
}

function noteField(value, onInput) {
  return h("label", { class: "field" }, h("span", { class: "meta-label" }, "Note to self"),
    h("textarea", { class: "note", rows: 5, placeholder: "Why you opened these, what's left to do, anything worth remembering", oninput: onInput }, value || ""),
  );
}

function nameField(value, onInput) {
  return h("input", { id: "drawerTitle", class: "drawer-title", value, "aria-label": "Group name", oninput: onInput });
}

const closeButton = () => h("button", { class: "chip small close", onclick: closeDrawer, "aria-label": "Close" }, "Close");

async function renderDrawer() {
  if (!drawer.key) return;
  const el = $("#drawer");

  if (drawer.kind === "saved") {
    const list = await getSaved();
    const entry = list.find((e) => e.id === drawer.key);
    if (!entry) return closeDrawer();
    const open = await syncOpen(entry);
    // Text edits save as you type, without redrawing the drawer.
    const save = () => {
      if (entry.groupId != null) chrome.tabGroups.update(entry.groupId, { title: entry.name }).catch(() => {});
      return putSaved(entry);
    };
    el.replaceChildren(
      h("div", { class: "drawer-head" }, nameField(entry.name, (e) => { entry.name = e.target.value; save(); }), closeButton()),
      metaRows([
        ["Status", open ? "Open in your tab bar" : "Closed"],
        ["Tabs", entry.tabs.length],
        ["Saved", new Date(entry.savedAt).toLocaleDateString()],
      ]),
      h("div", { class: "row" },
        open
          ? [
              h("button", { class: "primary", onclick: async () => { await focusSaved(entry); } }, "Show in tab bar"),
              h("button", { class: "chip", onclick: async () => { await closeSaved(entry); renderDrawer(); renderSaved(); } }, "Close tabs"),
            ]
          : h("button", { class: "primary", onclick: async () => { await reopenSaved(entry); renderDrawer(); renderSaved(); } }, `Reopen ${plural(entry.tabs.length, "tab")}`),
        h("button", { class: "chip quiet", onclick: async () => { await deleteSaved(entry.id); closeDrawer(); } }, "Delete"),
      ),
      noteField(entry.note, (e) => { entry.note = e.target.value; save(); }),
      entry.evidence ? h("div", { class: "field" }, h("div", { class: "meta-label" }, "Why these go together"), h("p", { class: "evidence" }, entry.evidence)) : null,
      h("div", { class: "field" }, h("div", { class: "meta-label" }, "Tabs"),
        tabList(open ? await chrome.tabs.query({ groupId: entry.groupId }) : entry.tabs, { movable: false })),
      h("p", { class: "hint" }, "Deleting removes it from Saved. Open tabs stay open."),
    );
    return;
  }

  const { send } = await candidateTabs();
  const live = new Map(send.map((t) => [t.id, t]));

  if (drawer.key === "other") {
    const tabs = suggestion.ungrouped.map((id) => live.get(id)).filter(Boolean);
    el.replaceChildren(
      h("div", { class: "drawer-head" }, h("h2", { id: "drawerTitle" }, "Other tabs"), closeButton()),
      h("p", { class: "hint" }, "Claude didn't see a clear group for these, so they stay as they are. Move one into a group if it belongs there."),
      h("div", { class: "field" }, h("div", { class: "meta-label" }, "Tabs"), tabList(tabs, { key: "none", movable: true })),
      h("div", { class: "drawer-foot" }, h("button", { class: "primary", onclick: closeDrawer }, "Done")),
    );
    return;
  }

  const group = suggestion.groups.find((g) => g.key === drawer.key);
  if (!group) return closeDrawer();
  const tabs = group.tabIds.map((id) => live.get(id)).filter(Boolean);

  const choices = h("fieldset", { class: "choices" },
    h("legend", { class: "meta-label" }, "What should happen"),
    actionsFor(group).map((a) => h("label", { class: `choice${group.action === a ? " on" : ""}` },
      h("input", {
        type: "radio", name: "drawer-action", value: a, checked: group.action === a,
        onchange: () => { group.action = a; renderDrawer(); renderSuggest(); },
      }),
      h("b", {}, ACTIONS[a].label),
      h("span", { class: "hint" }, actionHelp(group, a)),
    )),
  );

  if (group.addTo) {
    el.replaceChildren(
      h("div", { class: "drawer-head" },
        h("div", {}, h("div", { class: "kicker" }, "Adds to your saved group"), h("h2", { id: "drawerTitle" }, group.name)),
        closeButton(),
      ),
      metaRows([
        ["Tabs to add", tabs.length],
        ["Saved group", group.targetOpen ? "Open in your tab bar" : "Closed"],
        ["Claude", confidenceWords(group.confidence)],
      ]),
      choices,
      h("div", { class: "field" }, h("div", { class: "meta-label" }, "Why they fit"),
        h("p", { class: "evidence" }, group.reason),
        group.evidence ? h("p", { class: "hint" }, group.evidence) : null),
      h("div", { class: "field" }, h("div", { class: "meta-label" }, "Tabs to add"), tabList(tabs, { key: group.key, movable: true })),
      h("div", { class: "drawer-foot" }, h("button", { class: "primary", onclick: closeDrawer }, "Done")),
    );
    return;
  }

  el.replaceChildren(
    h("div", { class: "drawer-head" }, nameField(group.name, (e) => { group.name = e.target.value; }), closeButton()),
    metaRows([["Tabs", tabs.length], ["Claude", confidenceWords(group.confidence)]]),
    choices,
    noteField(group.reason, (e) => { group.reason = e.target.value; }),
    h("div", { class: "field" }, h("div", { class: "meta-label" }, "Why these go together"), h("p", { class: "evidence" }, group.evidence)),
    h("div", { class: "field" }, h("div", { class: "meta-label" }, "Tabs"), tabList(tabs, { key: group.key, movable: true })),
    h("div", { class: "drawer-foot" }, h("button", { class: "primary", onclick: closeDrawer }, "Done")),
  );
}

// ---------- wiring ----------

for (const link of document.querySelectorAll(".nav a")) {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    setPage(link.dataset.page);
  });
}
window.addEventListener("hashchange", () => setPage(location.hash.slice(1)));

$("#anthropicKey").addEventListener("input", saveSettings);
$("#autoSuggest").addEventListener("change", saveSettings);
$("#addToSaved").addEventListener("change", saveSettings);

$("#welcomeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#anthropicKey").value = $("#welcomeKey").value.trim();
  await saveSettings();
  renderGroupsPage();
  suggest();
});

$("#drawerScrim").addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drawer.key) closeDrawer();
});

// Keep pages current as tabs and tab groups change.
let refreshTimer = null;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => (page === "saved" ? renderSaved() : renderSuggest()), 250);
}
chrome.tabs.onCreated.addListener(refreshSoon);
chrome.tabs.onRemoved.addListener(refreshSoon);
chrome.tabs.onUpdated.addListener((_, change) => {
  if (change.url || "groupId" in change || change.pinned !== undefined) refreshSoon();
});
chrome.tabGroups?.onRemoved?.addListener(refreshSoon);
chrome.tabGroups?.onUpdated?.addListener(refreshSoon);

// In the side panel, Chrome already shows the extension's name, so hide ours
// and offer a full-page view instead.
if (!(await chrome.tabs.getCurrent())) {
  document.body.classList.add("in-panel");
  show("#expandBtn");
  $("#expandBtn").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") }));
}

await loadSettings();
setSaved(await getSaved());
setPage(location.hash.slice(1) || "groups");
// Group when tabbypatty opens; never in the background.
if (settings.autoSuggest && settings.anthropicKey && (await candidateTabs()).send.length >= 6) {
  suggest({ auto: true });
}
