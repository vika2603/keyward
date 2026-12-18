# Keyward changelog

## 1.9.0 (unreleased)

- Site rules now has separate views for websites, shared rules and domain matching. Search by name or paste a URL to see which settings apply. Click the current hostname in the popup to look it up.
- Edit settings in place, preview password changes and reset individual overrides to inherit a shared rule or a default. A site with its own password length shows where that value comes from.
- Pause, duplicate or reorder shared rules, choose several existing sites and see which settings are overridden. Websites and shared rules can be exported and imported together without changing other settings.
- Compare a saved address and a page URL locally using Bitwarden’s default matching method for that page and your equivalent domains.

## 1.8.5 (unreleased)

- Switching back to a new-password field shows the unused preview as soon as the menu is visible, without a loading animation. Clicks still require a stable frame, and confirmation passwords stay masked until then.
- Vault chevrons now activate the group heading without taking focus themselves. List measurements are batched across resizes.

## 1.8.4 (unreleased)

- New password suggestions appear while Apple Passwords and Bitwarden load. Clicks wait until the menu is stable.
- Changing a password rule refreshes an open suggestion. A password already filled on the same page stays available for confirmation.
- In Generator, preview changes and save them for the current host without changing a shared rule. The site menu shows which rule applies. Explicit site settings override built-in suggestions, while the form's own restrictions still apply.
- Site rules show which sites use a rule and where a site has its own settings.

## 1.8.3 (unreleased)

- Escape dismisses the context menu in Passwords and Bitwarden even when focus is moving or text composition has just ended. The search query and selected items stay in place.

## [1.8.2](https://github.com/vika2603/keyward/releases/tag/v1.8.2) · 2026-12-18

Changes since [1.7.2](https://github.com/vika2603/keyward/releases/tag/v1.7.2), including the 1.8.0 and 1.8.1 builds.

### Organize Bitwarden items

- Switch between a flat list, a folder tree and collections grouped by organization. Expand or collapse the whole tree, or right-click a folder to create a subfolder, rename it or delete it.
- Select multiple items with Command-click on macOS or Ctrl-click on Windows and Linux. Shift-click selects a range. Drag the selection into a folder or onto **No folder**. One **Undo** restores the previous folders.
- Hold a dragged item near the edge to scroll, or over a collapsed parent to open it.
- Before you add items to a collection, Keyward shows its full path and warns that members may gain access. Only collections in the same organization are available. Right-click an item to remove it from a collection. Keyward keeps the other assignments and requires at least one visible collection to remain.

### Find and use logins

- **This site** shows matches for the current site. The **Bitwarden** tab opens the full vault. Right-click a login in either provider or in search results for quick actions.
- When connecting Bitwarden, you can choose a login saved in Apple Passwords for the exact vault host. Changing the server clears the selection.
- Copy buttons appear when you hover over a row or focus it with the keyboard. Touch users keep direct access. The popup, generator and settings now share the same segmented controls and softer orange highlights.

### Fixes

- Unlocking Bitwarden from a login field returns focus to that field. Closing a context menu no longer leaves the previous row highlighted.
- Multi-step sign-ins keep the selected account when a site reformats a phone number. Keyboard fills and password prompts follow the intended account across steps.
- A previous clipboard timer no longer clears a newer Keyward copy prematurely. Rapid settings changes are preserved, and failed domain links are rolled back.

[Full comparison](https://github.com/vika2603/keyward/compare/v1.7.2...v1.8.2) · [Earlier releases](https://github.com/vika2603/keyward/releases)
