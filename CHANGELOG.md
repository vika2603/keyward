# Keyward changelog

## [1.11.1](https://github.com/vika2603/keyward/releases/tag/v1.11.1) · 2026-12-22

### Memory and responsiveness

- Load less code on websites and release field icons and listeners when forms disappear.
- Keep only the selected login when restoring its details in the popup. Searching a single vault skips unrelated vaults.
- Close the hidden clipboard page after each copy or clear, including when the write fails.

### Mac pairing

- Show the full focus outline around each digit of the six-digit pairing code in light and dark themes.

## [1.11.0](https://github.com/vika2603/keyward/releases/tag/v1.11.0) · 2026-12-22

### Login suggestions and registration

- Recover a generated username, email alias or password after a reload in the same tab. Reuse one field at a time or discard the draft. Recovery expires after ten minutes.
- Optionally remember the last alias method used per website. Try **Two words** in the username generator. Password suggestions also recognize common lists of forbidden symbols.
- Turn on **Prioritize frequently used logins on each site** in General to rank successful fills by frequency and recency within each vault. Each hostname learns separately. Pins stay first, and turning the switch off clears the ranking data.
- Password suggestions recognize common English and Chinese length and character requirements beside the field. Save a suggested rule for this site without changing your global generator or overwriting a shared rule.
- Clearing the password fields starts a fresh suggestion. Previewing a replacement keeps the original password available for confirmation.
- Choose a random username directly in the registration username field. Refresh to try another before filling it.
- Set up plus addressing, a catch-all domain or a forwarding service under **Settings → Email aliases**. Fill just the registration email field. Keyward contacts the forwarding service only when you choose to create an alias. API keys now stay in this browser profile in plain text, independently of Bitwarden. The update removes old forwarding settings. Re-enter your service credentials in Settings to use forwarding again.
- Use several alias methods together. Pick a favorite for sign-ups, hide individual methods, or switch in the email field without changing your preference. An open generator window follows service changes and keeps an existing alias available to copy if its key is cleared. Sending the website domain is optional and off by default. Keyward now distinguishes rejected keys, rate limits and timeouts.

### Popup and filling

- Compare passwords for matching usernames across vaults in **This site**. Collapse identical entries without modifying either vault.
- Start a password change from login details. Keyward prioritizes that account in the change tab and asks before updating the saved login.
- Add local nicknames, colors and shortcuts to logins. Open passkey settings for GitHub and Google from login details.
- Search vaults with Ctrl+Shift+Y. Clear the clipboard from the popup after copying a secret.
- Wait for a fresh verification code when a known code is about to expire. A failed fill now points to field correction in the context menu.
- Switching fields quickly keeps the email menu open even when a password suggestion arrives late.
- The generator stays centered when it is the only footer action and opens on the left when other actions are available, without sliding across the popup.
- On pages with both registration and sign-in, the form’s submit button takes priority over conflicting page headings. Icon-only actions with accessible labels count too.
- New password fields keep saved logins behind **View saved logins**. Choose an account to see its details without filling the form. **Fill same password** reuses a previously filled suggestion without showing it again.
- The Bitwarden account picker only switches accounts. Accounts sharing an email show the server first. Lock a selected account from the Keyward menu when multiple vaults are unlocked.
- When both providers are configured, **This site** and **Passwords** open without loading the full Bitwarden library. Right-click a Bitwarden result to move it to a folder or manage its collections.
- If a Bitwarden account fails to load, retry it without losing access to the other accounts. Pressing ↓ as a tab opens takes you to its first result when it arrives.
- The popup saves your scroll position when scrolling stops. Quick searches skip the loading animation and its screen reader announcement.
- A password rule saved while the field menu opens now applies to the first suggestion.
- Login details keep the username, website and link to Passwords when several records match the same account. A confirmed empty password appears as **Not saved**.
- Right-click the lock to choose a vault or click it to lock all. The unlock screen shows the server first for accounts sharing an email.

### Settings

- Keep the Passwords card steady when returning to Vaults while the Mac setup check runs.
- **General** opens with appearance and language and includes keyboard shortcuts and settings backups. Existing shortcut bookmarks still open the shortcut list.
- Manage **Recently used** in **General** even while your vaults are locked. Turning it off clears the session list.
- Add, edit and remove domains the same way in site rules, shared rules and equivalent domains. Domains added while editing a site get independent entries with the same settings and shared rule links.

## [1.10.0](https://github.com/vika2603/keyward/releases/tag/v1.10.0) · 2026-12-21

### Fill the right field

- Right-click an input to correct its type or ignore it. **Site rules** groups corrections under each website, where you can change the type or restore automatic detection. Corrections for fields without a unique identifier last only on the open page.
- Choose **Fill This Field Only** to fill a username, current password or verification code without submitting. Repeat the fill shortcut within 30 seconds to switch between matching logins.
- Pin a login for a website, pause Keyward for 15 minutes, an hour or the current tab, and resume from the popup or browser menu. The optional **Recently used** list keeps the last ten accounts filled this session.
- The browser menu distinguishes saved subdomains and vaults. Open a login, edit it, unlock a vault or search from the menu.

### Control site behavior

- **General** brings together filling, saving, vault selection, matching and password defaults. Previewing a password no longer changes your defaults. Choose **Save** to keep your changes.
- Site lookup shows where a setting comes from. Resolve ties between equally specific patterns, disable a host’s built-in field fixes, or remove its password override to use inherited settings. Switching to **General** and back preserves the lookup.
- Full settings backups include password preferences and field corrections. **Export sites and rules** leaves both out. Choose **Export with field corrections** to include corrections. Files without corrections leave existing ones untouched.
- The popup groups settings and window actions under **More**. Vault tabs keep their scroll positions, and login and note details show the vault below the item name.

### Fixes and compatibility

- Detection, filling and save prompts use consistent field types and keep separate forms apart. On supported sites that append a verification code to a password, Keyward waits for the code by default and avoids prompting to save it as a changed password.
- Security checkup opens known same-site password change pages when available. Login editors and the generator apply the same built-in website limits.
- Rapid vault selections keep each checked source. Saved generator preferences survive delayed reads, and an empty symbol set can no longer be saved with symbols enabled.
- Opening a site or shared rule from its menu keeps focus in the editor. Escape returns to the menu button.

[Full comparison](https://github.com/vika2603/keyward/compare/v1.9.5...v1.10.0) · [Earlier releases](https://github.com/vika2603/keyward/releases)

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
