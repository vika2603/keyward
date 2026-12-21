# Keyward changelog

## Unreleased

- Opening a site or shared rule from its menu keeps keyboard focus in the editor. Escape returns to the menu button.

- Look up a host in **Site rules** to see and toggle its built-in field fixes. Your own field corrections still apply. Detection, filling and save prompts now share field roles and keep separate forms apart.
- On sites that append a verification code to a password, Keyward waits for the code by default and skips update prompts for a recognized password followed by a code.
- Security checkup opens known same-site password change pages when available.

- Right-click an input to correct its type or ignore it. Reset a correction from the field or **Site rules**. For an input with no unique identifier, the change lasts only on the open page.
- Choose **Fill This Field Only** to fill a username, current password or verification code without submitting the form. With multiple matching accounts, repeat the fill shortcut (Control + Shift + U by default) within 30 seconds to switch accounts without submitting.
- Pin a login on a specific host in the browser menu or **This site**. Pins stay within each vault, separate from favorites.
- Pause Keyward on a host for 15 minutes, an hour or the life of the current tab. Resume from the browser menu or popup.
- **Recently used** is optional and off by default. It keeps the last ten accounts filled this session. Open details from the list or clear it at any time.

- The browser’s right-click menu distinguishes accounts by item name and saved subdomain. Open details, edit eligible logins, unlock a vault or search directly. More includes the generator and settings for the current site.
- **General** replaces **Fill and save** in Settings. Change filling, saving, vault selection and Bitwarden matching in one place. Switches apply immediately. Preview password changes and choose **Save** to keep them.
- Rapid vault selections now keep each checked source. A delayed read of password preferences can no longer replace a newer value in Settings.
- Switch between **Site rules** and **General** without losing the domain you’re checking or its expanded list of inherited settings.
- New and edited logins follow the same built-in website limits as the generator. Editing a login uses its current website fields.
- Remove a site’s password override from the generator to return to inherited settings. For equally specific patterns, expand the setting in site lookup to choose which pattern takes priority.
- Enabling symbols requires a nonempty symbol set. Older settings with an empty set use the default symbols.
- Settings exports now include password generation preferences. Sharing just sites and rules leaves global preferences out.

## [1.9.5](https://github.com/vika2603/keyward/releases/tag/v1.9.5) · 2026-12-18

Changes since [1.9.0](https://github.com/vika2603/keyward/releases/tag/v1.9.0), including the 1.9.1 through 1.9.4 builds.

### Find and organize Bitwarden items

- Choose a Bitwarden account to search just that vault. When a search comes up empty, broaden it without retyping. **This site** still combines vaults, and Passwords prompts you to search by website.
- Open a login or secure note to see its full folder path, organization and collections. Select a location to browse it in the right account. Right-click a heading for actions specific to that account, folder, organization or collection.
- Add a login or secure note directly to the folder you’re browsing. In **Secure notes**, **Add item** opens the note form. Switching accounts clears the folder. An empty note no longer changes the destination for your next note.
- Use Right to enter an expanded branch and Left to return to its parent, even when it has scrolled out of view. Clear filters to return to the tree.
- Favorite and edit stay in the detail header. **More actions** includes clone, transfer, archive and move to trash. Archived and trashed items have their own menus.

### Pick up where you left off

- Results, details and forms appear without a repeated fade. Short lookups skip the loading animation.
- Open the main list in a separate window with your account, filters, search and collapsed folders intact. The toolbar fits narrower windows.
- Keep the website you typed when switching between login and note drafts. A failed search or history request can be retried in place.
- **Generator** keeps unsaved options when you visit history or open a separate window on the same site. The rules menu shows the host, and long history entries wrap when revealed.
- **Security checkup** groups weak, reused and HTTP warnings by login. Filter by issue, inspect a login and return to the same spot. Open the login’s menu to change its password or check for breaches. Cross-vault comparisons stay separate.
- Locking a vault dismisses its report and updates backup and migration controls. Changing a backup file or passphrase clears the previous verification result.

[Full comparison](https://github.com/vika2603/keyward/compare/v1.9.0...v1.9.5) · [Earlier releases](https://github.com/vika2603/keyward/releases)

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
