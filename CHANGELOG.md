# Keyward changelog

## 1.9.5 · Unreleased

- Search only the selected account or provider. Empty results offer to widen the search without losing the query. The Passwords tab prompts for a website.
- Show results, details and edit forms as soon as they are ready. Short lookups skip the loading animation.
- Start new logins and secure notes in the folder being browsed. The Secure notes filter opens the note form directly. Switching accounts clears the folder, and an empty note no longer changes where the next note goes.
- Keep nested folder names recognizable in both filters and forms. Use Right to enter an open branch and Left to return to its parent, even when it has scrolled out of view.
- In Security checkup, open a login’s actions menu to change the password or check for breaches. The menu explains what the breach check sends before you choose it.

## 1.9.4 · Unreleased

- Open a folder, organization or collection from an active Bitwarden login or secure note. The list switches to the right account and clears the previous search.
- Keep missing parent names in folder and collection menus and leave room for the last part of a long path.
- Group weak, reused and HTTP warnings by login in Security checkup. Filter the list by issue and return to the same place after inspecting a login. Cross-vault comparisons remain separate.
- Show the current host in the generator’s site rules menu. Hide unused digit and symbol settings, and adjust passphrase word count with a slider or the keyboard.
- Simplify Fill and save settings and give in-page menu sections consistent spacing, including locked and unavailable vaults.

## 1.9.3 · Unreleased

- Keep unsaved password options when visiting history or opening a separate window on the same site. Revealed history entries wrap so the entire value is readable.
- Return to Security checkup after inspecting a finding. Locking a vault dismisses the report and updates backup and migration controls in Settings.
- Keep a typed website when switching between login and note drafts. Reject blank note names and offer a retry if a search or history request fails.
- Choose the collection when an organization has several. Changing the destination account resets its folder and organization choices.
- Clear an old backup verification result as soon as the file or passphrase changes.
- Keep folded folders when opening a separate window, follow the active site on return, and fit the toolbar on one line in narrower windows.

## 1.9.2 · Unreleased

- Login and secure note details show the full Bitwarden folder path and any organization and collections. The account name wraps when it needs more room.
- Keep favorite and edit in the header. Open **More actions** for clone, transfer, archive and move to trash.
- Open Keyward in a separate window from the main list. The new window keeps the selected account, search and filters.

## 1.9.1 · Unreleased

- Use **All accounts** to browse one Bitwarden account at a time. Search and new items follow the selected account. The combined **This site** tab still covers every vault.
- Pick a collection under its organization in one menu. Clear filters to return to the tree. Searching also reveals results in collapsed accounts.
- Right-click an account, folder, organization or collection for actions that apply there. Archived and trashed items now offer details and, when permitted, restore actions.

## [1.9.0](https://github.com/vika2603/keyward/releases/tag/v1.9.0) · 2026-12-18

Changes since [1.8.2](https://github.com/vika2603/keyward/releases/tag/v1.8.2), including the 1.8.3 through 1.8.5 builds.

### See what applies to a website

- **Site rules** now has three views. In **Websites**, search for a domain or paste a URL to see the settings that apply and where they come from. You can also click the hostname in the popup to look up the current site.
- Edit settings directly and preview password changes. If a site sets its own password length, use **Use inherited value** to follow its shared rule or default again without changing other settings.
- In **Shared rules**, assign several sites at once, duplicate a rule, pause it or change its priority. When two rules on a site set the same option, the higher one wins. The site's own settings take priority over both.
- Export or import websites and shared rules together. Import replaces those two lists after confirmation and leaves other settings intact.
- In **Domain matching**, test a saved URI against a page URL locally using the site's default Bitwarden match method and your equivalent domains.

### Password suggestions and keyboard controls

- Password suggestions can appear while vaults load. Changing a rule updates an open suggestion. Returning to a new-password field shows its unused preview again. A filled password stays available for confirmation.
- Save password options for the current host from **Generator**. Explicit site settings take priority over built-in suggestions. The form's own restrictions still apply.
- Escape dismisses context menus in both vaults without clearing your search or selection. Vault headings keep keyboard focus when expanded or collapsed.

[Full comparison](https://github.com/vika2603/keyward/compare/v1.8.2...v1.9.0) · [Earlier releases](https://github.com/vika2603/keyward/releases)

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
