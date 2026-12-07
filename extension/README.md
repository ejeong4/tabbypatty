# tabbypatty

A Chrome extension built on one idea: every open tab is a decision you haven't made yet.

Claude looks at your loose tabs and suggests groups by what you're working on, not by website. For each group you choose:
- **Keep open:** it becomes a named, colored Chrome tab group, and is saved.
- **Save and close:** the tabs close, and the group is saved so you can reopen it later.
- **Skip:** nothing happens.

When loose tabs clearly belong to a group you already saved, Claude suggests adding them to it instead of starting a new one. These show as blocks labeled "Adds to your saved group". For an open group, the tabs join its Chrome tab group. For a closed group, they're saved into it and closed. Undo reverses either. To allow this, Claude also sees the names and notes of your open saved groups and the 20 most recent closed ones. You can turn it off in Settings.

## Pages
- **Groups:** Claude's suggestions, shown as square blocks. Click one to rename it, write a note to self, see why the tabs go together, move tabs between groups, or change what happens. **Apply** (in the bar at the bottom) does everything at once, and **Undo** reverses it.
- **Saved:** every group you've applied, shown the same way. Open groups stay in sync with your tab bar. Closed groups can be reopened as a tab group. Notes can be edited anytime.
- **Settings:** your Claude API key, and whether to group automatically when tabbypatty opens.

## Which tabs are sent to Claude
Only **loose** tabs: open web pages that aren't pinned and aren't already in a tab group. That's also why kept-open groups never get regrouped. Email, banking, payment, password, sign-in and incognito tabs are never sent. "What Claude sees" lists exactly what is sent. Grouping runs only when you open tabbypatty, never in the background.

The badge on the toolbar icon shows how many loose tabs you have.

## Setup
1. Go to `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Click the tabbypatty icon, or press **Alt+Shift+T**. It opens in Chrome's side panel, and **↗** opens a full-page view.
4. Paste a Claude API key from <https://console.anthropic.com/settings/keys>. It's stored only in this browser.

## Files
| File | What it does |
|---|---|
| `manifest.json` | Permissions (tabs, tab groups, storage, side panel), icons and the shortcut |
| `background.js` | Side panel behavior and the loose-tab badge |
| `app.html` / `app.css` / `app.js` | The Groups, Saved and Settings pages and the group drawer |
| `lib/groups.js` | The Claude call: privacy filter, prompt, schema and validation |
| `icons/` | Toolbar and extension icons (16, 32, 48 and 128 px) |

## Icons
The icons are drawn by `../dev/make-icons.py`. To change the logo, edit that script and run:

    python3 dev/make-icons.py

`manifest.json` points Chrome at them: `icons` covers the extensions page and the Chrome Web Store, and `action.default_icon` covers the toolbar. `app.html` uses `icon-32.png` as the favicon for the full-page view.

## Previewing the UI without a key
`../dev/` has a mocked preview with fake tabs, fake tab groups and a fake Claude reply. From the project folder, run:

    python3 dev/build-preview.py && python3 -m http.server 8765

Then open http://localhost:8765/dev/preview.html. Add `?fresh` to see the first run, or `?panel` to see the side-panel layout.
