// Dev-only: fakes the chrome.* APIs and Claude's reply so the UI can be
// previewed in a normal browser. Not part of the extension.
// ?fresh = first run (no key) · ?panel = side-panel mode
(() => {
  const params = new URLSearchParams(location.search);
  const fav = (host) => `https://www.google.com/s2/favicons?domain=${host}&sz=32`;
  let nextTabId = 200;
  let nextGroupId = 10;

  const tabs = [
    ["https://www.youtube.com/watch?v=v1", "Fred again.. & Skrillex - Rumble (Official Video) - YouTube", "youtube.com"],
    ["https://www.youtube.com/watch?v=v2", "FISHER - Losing It [Extended Mix] - YouTube", "youtube.com"],
    ["https://www.youtube.com/watch?v=v3", "Bicep | Glue (Live at Printworks) - YouTube", "youtube.com"],
    ["https://claude.ai/chat/1", "Portfolio site structure", "claude.ai"],
    ["https://claude.ai/chat/2", "Palantir show & tell ideas", "claude.ai"],
    ["https://chatgpt.com/c/3", "Chrome tab groups API question", "chatgpt.com"],
    ["https://www.coursera.org/learn/stats/lecture/4", "Hypothesis testing | Coursera", "coursera.org"],
    ["https://arxiv.org/pdf/2401.00001.pdf", "2401.00001.pdf", "arxiv.org"],
    ["https://en.wikipedia.org/wiki/Bayes%27_theorem", "Bayes' theorem - Wikipedia", "wikipedia.org"],
    ["https://www.behance.net/gallery/1", "Fintech dashboard case study", "behance.net"],
    ["https://dribbble.com/shots/2", "Dark data table UI", "dribbble.com"],
    ["https://news.ycombinator.com/", "Hacker News", "news.ycombinator.com"],
    ["https://developer.chrome.com/docs/extensions/reference/api/tabGroups", "chrome.tabGroups | Chrome for Developers", "developer.chrome.com"],
    ["https://mail.google.com/mail/u/0/#inbox", "Inbox (3) - Gmail", "mail.google.com"],
    ["https://www.figma.com/file/abc", "tabbypatty – UI", "figma.com"],
    ["https://www.notion.so/roadmap", "Q4 Roadmap", "notion.so"],
  ].map(([url, title, host], i) => ({ id: i + 1, url, title, favIconUrl: fav(host), windowId: 1, pinned: false, groupId: -1 }));

  // Two tabs already in a Chrome tab group: these must not be regrouped.
  const groups = [{ id: 1, title: "Work", color: "blue" }];
  tabs.find((t) => t.id === 15).groupId = 1;
  tabs.find((t) => t.id === 16).groupId = 1;

  const store = params.has("fresh") ? {} : { settings: { anthropicKey: "demo", autoSuggest: true } };
  const listeners = () => ({ addListener() {} });

  window.chrome = {
    runtime: { getURL: (p) => p },
    storage: { local: {
      get: async (k) => {
        const keys = typeof k === "string" ? [k] : Array.isArray(k) ? k : Object.keys(store);
        return Object.fromEntries(keys.filter((key) => key in store).map((key) => [key, structuredClone(store[key])]));
      },
      set: async (o) => Object.assign(store, structuredClone(o)),
      remove: async (k) => [].concat(k).forEach((key) => delete store[key]),
    } },
    windows: {
      getLastFocused: async () => ({ id: 1 }),
      update: async () => {},
    },
    tabGroups: {
      get: async (id) => {
        const g = groups.find((x) => x.id === id);
        if (!g) throw new Error("No group with id");
        return g;
      },
      query: async ({ title }) => groups.filter((g) => g.title === title),
      update: async (id, props) => Object.assign(groups.find((g) => g.id === id), props),
      onRemoved: listeners(), onUpdated: listeners(),
    },
    tabs: {
      query: async (q = {}) => tabs.filter((t) => (q.groupId == null || t.groupId === q.groupId)),
      getCurrent: async () => (params.has("panel") ? undefined : { id: 99 }),
      create: async ({ url, title }) => {
        const t = { id: nextTabId++, url, title: title || url, favIconUrl: fav(new URL(url).hostname), windowId: 1, pinned: false, groupId: -1 };
        tabs.push(t);
        return t;
      },
      remove: async (id) => {
        const i = tabs.findIndex((x) => x.id === id);
        if (i !== -1) tabs.splice(i, 1);
        for (const g of [...groups]) if (!tabs.some((t) => t.groupId === g.id)) groups.splice(groups.indexOf(g), 1);
      },
      update: async () => {},
      group: async ({ tabIds, groupId }) => {
        const id = groupId ?? nextGroupId++;
        if (groupId == null) groups.push({ id, title: "", color: "grey" });
        tabs.forEach((t) => tabIds.includes(t.id) && (t.groupId = id));
        return id;
      },
      ungroup: async (tabIds) => {
        tabs.forEach((t) => [].concat(tabIds).includes(t.id) && (t.groupId = -1));
        for (const g of [...groups]) if (!tabs.some((t) => t.groupId === g.id)) groups.splice(groups.indexOf(g), 1);
      },
      onCreated: listeners(), onRemoved: listeners(), onUpdated: listeners(),
    },
  };

  const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  const realFetch = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.href);
    if (url.hostname !== "api.anthropic.com") return realFetch(input, init);
    await new Promise((r) => setTimeout(r, 1200));
    const body = JSON.parse(JSON.parse(init.body).messages[0].content);
    const sent = body.tabs.map((t) => t.id);
    const existing = body.existing_groups ?? [];
    // Additions: new tabs that clearly match a saved group.
    const additions = [];
    const addIf = (name, re, reason, evidence) => {
      const target = existing.find((e) => e.name === name);
      const ids = body.tabs.filter((t) => re.test(t.title)).map((t) => t.id);
      if (target && ids.length) {
        additions.push({ existing_group_id: target.id, name, tab_ids: ids, reason, evidence, action: target.open ? "keep" : "park", color: "grey", confidence: 0.9 });
      }
    };
    addIf("Stats Exam", /p-value|probabilit|statistic/i, "More material for the stats exam", "'P-values explained' matches the hypothesis testing lecture");
    addIf("tabbypatty Build", /sidePanel|manifest|extension/i, "More docs for building the extension", "'chrome.sidePanel' sits with the tabGroups reference");
    const only = (ids) => ids.filter((id) => sent.includes(id));
    const groupsOut = [
      { name: "Music to Save", tab_ids: only([1, 2, 3]), reason: "Songs I want in my library", evidence: "YouTube music uploads: an official video, an extended mix and a live set", action: "park", color: "green", confidence: 0.95 },
      { name: "tabbypatty Build", tab_ids: only([6, 13]), reason: "Building the tabbypatty extension", evidence: "'Chrome tab groups API question' and the chrome.tabGroups reference", action: "keep", color: "blue", confidence: 0.88 },
      { name: "Show & Tell Prep", tab_ids: only([5, 10, 11]), reason: "Preparing my Palantir show & tell", evidence: "'show & tell ideas' chat plus 'fintech dashboard' and 'dark data table' shots", action: "keep", color: "purple", confidence: 0.74 },
      { name: "Stats Exam", tab_ids: only([7, 8, 9]), reason: "Studying for my stats exam", evidence: "'Hypothesis testing' lecture, 'Bayes' theorem' and a paper PDF", action: "park", color: "yellow", confidence: 0.81 },
    ].filter((g) => g.tab_ids.length >= 2).map((g) => ({ existing_group_id: "", ...g }));
    groupsOut.push(...additions);
    const used = new Set(groupsOut.flatMap((g) => g.tab_ids));
    return json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify({ groups: groupsOut, ungrouped_tab_ids: sent.filter((id) => !used.has(id)) }) }],
    });
  };
})();
