# Keyward changelog

## [1.17.1](https://github.com/vika2603/keyward/releases/tag/v1.17.1) · 2026-12-31

### Side panel

- Fixed a Chrome 159 crash when adding an account or switching settings sections inside the side panel. The incoming section now fades in once it is ready. Standalone settings and the main panel keep their page transitions.

## [1.17.0](https://github.com/vika2603/keyward/releases/tag/v1.17.0) · 2026-12-31

### Side panel

- Reloading a website at the same address keeps the selected item open. In a wide panel, **This site**, **Passwords** and **Bitwarden** each remember their selected item and list position. Closing the details pane clears that tab's selection.
- Switching browser tabs, navigating to a different address or locking a vault clears remembered selections. Returning to an item does not restore a revealed password.
- Search results remember their own scroll position in each vault tab. Clearing the search restores the previous list position.

### Quick actions and settings

- Press **⌘K** or **Ctrl+K** from the vault list to search commands in English or Chinese, regardless of the display language. Open a settings section directly, or select the search option to look for an item in your vault.
- Settings keep the current section visible until the next one is ready and remember where you scrolled in each section. Page transitions respect reduced motion.
- When Passwords returns multiple choices for unlocking Bitwarden, choose one from a dropdown. A single match still works directly.
- After moving a Bitwarden login or note to the trash, choose **Undo** to restore it.

## [1.16.0](https://github.com/vika2603/keyward/releases/tag/v1.16.0) · 2026-12-30

### Filling and unlocking

- When there are no suggestions, the field icon stays available. Click it or press **Arrow Down** to open the menu. Typing a password or pressing **Esc** cancels a pending menu.
- Keyward distinguishes logins that share a username and host. Bitwarden updates use the selected login or a unique password match when several entries share a username.
- The Bitwarden unlock screen distinguishes same-name Passwords entries and omits services that Passwords cannot select for a password read.

### Side panel and popup

- Pair Passwords from a field menu in the open side panel. Finishing or going back restores your previous screen and filters.
- Search stays above the vault tabs. The side panel shows details beside the list from 560 px wide, and saved labels update in the list immediately.
- If Bitwarden sync fails, use the sync button to see the error and retry.

### Local logs

- Choose **TRACE** in the log toolbar to follow a request through matching, filling and saving. Inspect related operations and timings, or fold repeated events.
- Logging remains off by default. Copies and downloads redact local identifiers.

## [1.15.0](https://github.com/vika2603/keyward/releases/tag/v1.15.0) · 2026-12-30

### Side panel and settings

- In side panel mode, click the arrow at the edge of a website to open or close Keyward. Drag it up or down to move it. You can turn it off in General settings. The arrow appears on browsers that support both actions and report panel changes.
- Open Settings directly from the gear. In the side panel, the expand button opens the current section in a new tab and closes the panel on supported browsers.
- Drag the settings divider to adjust the navigation width. Section icons stay in place when you collapse or expand the labels. Narrow windows show the same sections across the top.
- Vaults, email aliases and site rules now share a simpler layout. In domain groups, **Add to list** edits the draft and **Save group** saves it.

### Local diagnostic logs

- Turn on **General → Enable logging** to investigate an issue. Logging is off by default. Choose a log level, size limit and when to stop recording.
- Search requests and results, inspect related operations, or download a redacted report. Keyward never uploads logs. The local view can show site addresses, usernames and search terms.

## [1.14.0](https://github.com/vika2603/keyward/releases/tag/v1.14.0) · 2026-12-29

### Side panel

- Choose **Settings → General → Toolbar icon opens → Side panel** to keep Keyward beside your tabs. The popup remains the default. The setting appears in browsers with side panel support.
- The panel follows the active tab in its own window. Settings open inside the panel, and Back returns you to your list or tool.
- In a wide panel, select a login or note to see its details beside the list. Drag the divider to adjust the width, double-click to reset it, or close the details to use the full width for the list.

### Finding and updating logins

- The popup and side panel share the same layout, with vault tabs above search. Click anywhere in a highlighted row to open its details. Copy buttons work independently.
- Filter the current site's Passwords logins by username, email or nickname. Logins appear while Keyward checks which accounts have verification codes, and the list updates when the available codes change.
- Clearing a search just before closing the popup now keeps it cleared when you reopen it.
- Keyward reports when Apple Passwords cannot confirm an update. A move between vaults keeps the original login if the destination update was unconfirmed.

## [1.13.3](https://github.com/vika2603/keyward/releases/tag/v1.13.3) · 2026-12-29

### Finding logins in Passwords

- The popup now accepts a host with a port or a full web address when searching Passwords. The lookup uses the host name.
- The sign-in menu's filter now matches additional websites saved on a login, including IP addresses.

### Settings and toolbar

- When you choose two settings or site rules files in quick succession, the import prompt now shows the last file you chose.
- The toolbar badge now uses a lighter orange.

## [1.13.2](https://github.com/vika2603/keyward/releases/tag/v1.13.2) · 2026-12-27

### Bitwarden sync and folders

- The popup now refreshes after the background sync that follows unlock. Deleted items disappear from the list and trash, and new empty folders appear in All items without a manual refresh.
- Creating, renaming or deleting a folder during a sync now refreshes the folder tree after the change.
- If a sync fails, the popup tells you when it is showing cached data.

## [1.13.1](https://github.com/vika2603/keyward/releases/tag/v1.13.1) · 2026-12-25

### Folder browsing

- Clearing a search with no matches restores the visible folders and items at your previous scroll position, even when Chrome skips a scroll event.

## [1.13.0](https://github.com/vika2603/keyward/releases/tag/v1.13.0) · 2026-12-25

### Organize Bitwarden vaults

- **All items** now shows folders above unfiled items, including empty folders. Create a folder or subfolder and Keyward opens its parents and highlights it. Search across folders, then clear the search to return to your place.
- Create folders while saving items, drag items between folders and undo moves. Use **Folder options** to expand or collapse all folders or group shared items by collection.
- Add, view and edit cards, identities and existing SSH keys. Sensitive fields are hidden by default. Card and identity autofill and SSH key generation are not included in this release.
- Save named logins without a website. Search by item ID or use scoped queries such as `>notes:invoice`. Attachment names are searchable. Cross-vault moves are blocked for items with attachments to avoid losing files.

### Signing in

- Choose Passwords when signing in to or unlocking Bitwarden. If pairing is needed, finish it and return to the pending sign-in.
- Optionally remember the last sign-in method for a site. Enable **Remember sign-in methods** in General settings to see the hint. The feature is off by default.
- Improved passkey selection, field corrections and context menus. The account list uses a small history icon for the last used login.

### Removed

- Removed the encrypted offline backup export and verification tools. Keyward had no restore workflow for these files. Encrypted vault caching for offline unlock remains available.

## [1.12.0](https://github.com/vika2603/keyward/releases/tag/v1.12.0) · 2026-12-25

### Sign in to Bitwarden with Passwords

- **Sign in with Passwords** on the Bitwarden sign-in page signs in with the account that Passwords keeps for the chosen server: bitwarden.com, bitwarden.eu or a self-hosted one. Several accounts open a list to choose from.
- Click the email or master password field to list those accounts under it. Choosing one signs in.
- Reading a login from Passwords no longer fails when it is saved for several websites. A login saved anywhere on a Bitwarden cloud region is offered for that region.
- The server stands below the form as **Server:**, with **Self-hosted** beside it until a self-hosted server is set up. The sign-in button stands apart from the other ways to sign in.

### Filling on websites

- The field menu fills on the first click and says what it waits for when a fill takes time.
- The field icon and the menu stay with a field that the page renders again, moves or reveals, and move with a page pulled past its edge.
- The menu no longer shifts off its field when a scrollbar appears. Account names get a full row.
- From the menu's filter, ↓ goes to the likeliest login and Enter chooses it.
- Passwords codes show sooner after pairing, and filling one asks for Touch ID without listing the logins again.
- The save prompt appears once the next page is ready, and not when a site asks for the password again. Its name and folder sit under **More options**, and its lists open in place.

### Popup and settings

- Vaults and their tabs keep one order, Passwords first, whichever was unlocked first or holds a pinned or recently used login.
- After an unlock the popup lists its logins at once, and open pages and the toolbar follow.
- The popup opens without a selected card, keeps the last list in view while the next one loads, and lines up on one grid.
- Lists open flush with their field, and a long account name no longer runs under the check mark.
- Settings unfold in one motion and draw each page at once.

### Performance

- The background starts faster: the public suffix list is bundled once, and interface texts and the QR reader load only where they are used.
- Pages that poll in the background no longer keep Keyward's worker running. It watches script requests only around a sign-in.
- Scanning a page for fields does less work on pages with page-wide forms and many pictures.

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
