# tabbypatty

A Chrome extension that groups your open tabs by **what you're working on**, not which website they're from. Claude suggests the groups; you decide what stays open, what gets saved for later, and what Claude never sees.

Case study: <https://www.emilyjeong.com/projects/tabbypatty>

Designed and built solo by [Emily Jeong](https://www.emilyjeong.com) (Sep – Oct 2026), using Claude Code and Claude as collaborators.

## Try it

You need Chrome and a Claude API key.

1. Download this repo (**Code → Download ZIP**) and unzip it, or `git clone` it.
2. Go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. Click the tabbypatty icon in the toolbar, or press **Alt+Shift+T**. It opens in Chrome's side panel; **↗** opens a full-page view.
5. Paste a Claude API key from <https://console.anthropic.com/settings/keys>. It's stored only in your browser.
6. Hit **Group my tabs**.

No API key? You can click through the whole UI with fake tabs and a fake Claude reply. From the repo folder, run:

    python3 dev/build-preview.py && python3 -m http.server 8765

Then open <http://localhost:8765/dev/preview.html>. Add `?fresh` to see the first run, or `?panel` for the side-panel layout.

## How it works

- **Groups:** Claude's suggestions, each named after a goal ("Checking my live portfolio against the local version") with the evidence for why the tabs fit and how confident it is. Rename a group, leave a note to self, move tabs, or choose what happens: **keep open** as a Chrome tab group, **save and close**, or **skip**. Nothing changes until you hit **Apply**, and **Undo** reverses it.
- **Saved:** every group you've applied, with its note. Closed groups reopen as a tab group in one click. New tabs that clearly belong to a saved group are suggested as additions instead of a new pile.
- **Settings:** your API key, and whether to group automatically when tabbypatty opens.

## Privacy

Only **loose** tabs are sent: open web pages that aren't pinned and aren't already in a tab group. Email, banking, payment, password, sign-in, health and incognito tabs are never sent, and query strings are stripped. **What Claude sees** lists exactly what was sent. Grouping runs only when you open tabbypatty, never in the background.

## How it was built

I designed and built tabbypatty myself, with AI as a collaborator rather than the decision-maker.

- **Claude Code** for building the extension with me: the Chrome tab and tab-group APIs, the side panel, and the UI, from my direction. The mocked preview in `dev/` let me iterate on the design with fake tabs instead of reloading the real extension.
- **Claude (chat)** for working through ideas outside the codebase.
- **I decided** the product: grouping by intent with descriptive names, showing Claude's reasoning on every group, keep-open vs. save-and-close, notes to self, adding tabs to existing groups, the full-page view, and what is never sent.

The grouping prompt, JSON schema and validation live in [`extension/lib/groups.js`](extension/lib/groups.js). Claude only proposes; the code checks every tab id it returns before anything is shown.

## Files

| Path | What it does |
|---|---|
| `extension/manifest.json` | Permissions (tabs, tab groups, storage, side panel), icons and the shortcut |
| `extension/background.js` | Side panel behavior and the loose-tab badge |
| `extension/app.html`, `app.css`, `app.js` | The Groups, Saved and Settings pages and the group drawer |
| `extension/lib/groups.js` | The Claude call: privacy filter, prompt, schema and validation |
| `extension/icons/` | Toolbar and extension icons |
| `dev/` | Mocked Chrome APIs and a preview page for designing without a key; the icon generator |
