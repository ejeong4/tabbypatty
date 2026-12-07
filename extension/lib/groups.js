// Asks Claude to look at the open tabs and propose groups by task or project,
// not by website. Claude only proposes; the person approves in the UI.

const API_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-opus-5-5";

export const GROUP_ACTIONS = ["keep", "park", "ignore"];
export const GROUP_COLORS = ["blue", "purple", "cyan", "green", "yellow", "orange", "pink", "red", "grey"];

// Never sent to Claude: signed-in inboxes, money, health, passwords, admin pages.
const PRIVATE_HOSTS = [
  "mail.google.com", "outlook.live.com", "outlook.office.com", "mail.yahoo.com", "proton.me",
  "accounts.google.com", "myaccount.google.com", "login.microsoftonline.com",
  "paypal.com", "venmo.com", "chase.com", "bankofamerica.com", "wellsfargo.com", "capitalone.com",
  "1password.com", "bitwarden.com", "lastpass.com", "mychart.org",
];
const PRIVATE_WORDS = /\b(bank|banking|login|sign ?in|password|checkout|payment|tax|medical|patient)\b/i;

export function isPrivateTab(tab) {
  const url = tab.url || tab.pendingUrl || "";
  if (tab.incognito || !/^https?:/.test(url)) return true;
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return true;
  }
  if (PRIVATE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  return PRIVATE_WORDS.test(tab.title || "") || PRIVATE_WORDS.test(host);
}

// What Claude sees for one tab: no query strings except a YouTube video id.
export function describeTab(tab) {
  const u = new URL(tab.url || tab.pendingUrl);
  const video = u.searchParams.get("v");
  const where = (u.hostname.replace(/^www\./, "") + u.pathname).slice(0, 120) + (video ? `?v=${video}` : "");
  return { id: tab.id, title: (tab.title || "").slice(0, 150), url: where };
}

const SCHEMA = {
  type: "object",
  properties: {
    groups: {
      type: "array",
      items: {
        type: "object",
        properties: {
          existing_group_id: {
            type: "string",
            description: "The id of a saved group these tabs should be added to, or an empty string for a new group.",
          },
          name: { type: "string", description: "2 to 4 words, title case, names the task or project. For an addition, the saved group's name." },
          tab_ids: { type: "array", items: { type: "integer" } },
          reason: {
            type: "string",
            description: "First person, one line: why the user probably opened these, e.g. 'Studying for my stats exam'.",
          },
          evidence: {
            type: "string",
            description: "What links these tabs, citing concrete words from their titles or sites. Under 20 words.",
          },
          action: { type: "string", enum: GROUP_ACTIONS },
          color: { type: "string", enum: GROUP_COLORS },
          confidence: { type: "number", description: "0 to 1: how sure you are these tabs belong together." },
        },
        required: ["existing_group_id", "name", "tab_ids", "reason", "evidence", "action", "color", "confidence"],
        additionalProperties: false,
      },
    },
    ungrouped_tab_ids: { type: "array", items: { type: "integer" } },
  },
  required: ["groups", "ungrouped_tab_ids"],
  additionalProperties: false,
};

const SYSTEM = `You help someone deal with too many open browser tabs. Each tab is an unfinished decision: they opened it for a reason and haven't acted on it yet.

Group the tabs by the task or project they serve, not by website. A ChatGPT chat and a Dribbble shot belong together if both are about the same portfolio redesign; two Claude chats about unrelated topics do not. Read titles closely: shared names, topics and vocabulary are the strongest signal.

Rules:
- Every group has at least 2 tabs. A tab that fits no group goes in ungrouped_tab_ids.
- Each tab id appears exactly once, either in one group or in ungrouped_tab_ids. Use only the ids you were given.
- Choose the action:
  - "keep": active work they are likely in the middle of right now. These stay open as a named Chrome tab group.
  - "park": something to come back to later, not now: study material, inspiration, reading lists, music to listen to, research for a future task. These tabs close.
  - "ignore": when grouping would not help, for example a set of unrelated one-off pages.
  Groups with "keep" or "park" are saved either way, so the name and reason should still make sense weeks later.
- Write the reason the way the person would say it to themselves. Don't invent specifics like dates or names that aren't in the titles.
- Evidence must point at concrete words from the tabs, so the person can check your reasoning.
- Give each group a different color when you can.
- Keep names short and plain, the way a person would label a folder: "Stats Exam", not "Statistical Learning Resources".
- Prefer 2 to 6 groups. Lower confidence when the link between tabs is a guess.

Saved groups:
- You may also get existing_groups: groups the person already saved, with an id, name, note and whether they are open.
- When loose tabs clearly belong to a saved group (same project, same topic, the note describes them), return them as an addition: set existing_group_id to that group's id, use its name, and list only the new tab ids. An addition can have a single tab.
- Only add when the fit is clear and you'd put confidence at 0.8 or higher. When in doubt, make a new group or leave the tabs ungrouped. A wrong addition is worse than a missing one.
- Never make a new group that duplicates a saved one; add to the saved group instead.
- For an addition, the action is "keep" if the saved group is open and "park" if it is closed. The reason says why the new tabs fit, e.g. "More practice problems for the exam".
- For a new group, existing_group_id is an empty string.`;

export class GroupingError extends Error {}

// existing: [{ id, name, note, open }] — saved groups that new tabs may be added to.
export async function suggestGroups(apiKey, tabs, existing = []) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "server-side-fallback-2026-07-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 16000,
      // Grouping is a judgment call across many items; medium effort balances quality and wait.
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(existing.length ? { tabs, existing_groups: existing } : { tabs }, null, 1) }],
    }),
  });

  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.json()).error?.message ?? "";
    } catch {}
    if (res.status === 401) throw new GroupingError("Your Claude API key was rejected. Check it in Settings.");
    if (res.status === 429) throw new GroupingError("Claude is rate-limiting requests. Wait a minute and try again.");
    throw new GroupingError(`Claude request failed (${res.status}). ${detail}`.trim());
  }

  const message = await res.json();
  if (message.stop_reason === "refusal") throw new GroupingError("Claude declined to group these tabs.");
  if (message.stop_reason === "max_tokens") throw new GroupingError("Too many tabs for one pass. Close a few and try again.");
  const text = message.content.find((b) => b.type === "text")?.text;
  if (!text) throw new GroupingError("Claude returned no groups.");

  // Keep Claude honest: only real ids, each used once; new groups need 2+ tabs,
  // additions need a real saved group and at least one tab.
  const known = new Set(tabs.map((t) => t.id));
  const savedIds = new Set(existing.map((e) => e.id));
  const used = new Set();
  const { groups } = JSON.parse(text);
  const clean = [];
  for (const g of groups) {
    const target = savedIds.has(g.existing_group_id) ? g.existing_group_id : "";
    const ids = g.tab_ids.filter((id) => known.has(id) && !used.has(id));
    ids.forEach((id) => used.add(id));
    if (ids.length >= (target ? 1 : 2)) clean.push({ ...g, existing_group_id: target, tab_ids: ids });
    else ids.forEach((id) => used.delete(id));
  }
  return { groups: clean, ungrouped: tabs.map((t) => t.id).filter((id) => !used.has(id)) };
}
