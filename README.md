# Keyward

A browser extension for filling, generating, and saving passwords with macOS **Passwords** and **Bitwarden**.

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/keyward/cogidagilmngdlihdjjccknibagpjimh)

[Changelog](CHANGELOG.md) · [Download a release](https://github.com/vika2603/keyward/releases/latest)

![The Keyward menu under a sign-in field, listing logins from Passwords and Bitwarden](store/en/screenshot-1-fill.png)

<p>
  <img src="store/en/screenshot-2-popup.png" width="49%" alt="The popup with the current site's logins from Passwords and two Bitwarden accounts">
  <img src="store/en/screenshot-3-generator.png" width="49%" alt="The password generator">
  <img src="store/en/screenshot-4-save.png" width="49%" alt="The offer to save a new login after signing up">
  <img src="store/en/screenshot-5-settings.png" width="49%" alt="Site rules showing effective settings for each website">
</p>

## Build

Requires [mise](https://mise.jdx.dev) (and macOS 14 or later for Passwords).

```sh
mise install
pnpm install
pnpm build
```

Open `chrome://extensions`, enable Developer mode, and load `.output/chrome-mv3` as an unpacked extension. To use Passwords on macOS, follow the connection prompt in the extension.

`pnpm zip` packages the extension for the Chrome Web Store as `.output/keyward-<version>-chrome.zip`. The package carries no manifest key, since the store assigns the extension ID.

### Settings

The toolbar popup opens Settings in a browser tab. The side panel shows Settings in place. Choose **Open in a new tab** to open the current section and close the side panel on supported browsers. Unsaved edits and protocol exchanges stay in the original view and are lost when it closes.

In side panel mode, click the arrow at the edge of the page to open or close Keyward. It follows the browser’s side panel position. Drag it up or down to move it. On supported browsers, **General → Appearance → Show side panel button at page edge** turns it on or off across all enabled sites.

Drag the navigation divider to resize the sidebar. Double-click it to reset the width, or use the arrow keys and Enter. The bottom button switches between icons and labels. The full tab and side panel remember their own widths and display preferences. Narrow views show one row of icons at the top. Hover over an icon or focus it with the keyboard to see its name.

### Diagnostic logging

Choose **General → Enable logging**. Logging starts off in all builds. Turning it on starts recording, reveals the log settings and adds **Logs** to the navigation.

- Set the log level beside the recording button or in **General**. Changes apply to new entries and leave existing rows in place. The default level is **INFO**. Choose **DEBUG** for business decisions or **TRACE** for pending requests, field probes, background checks and per-rule matching counts. **WARN** keeps warnings and errors, and **ERROR** keeps errors alone.
- **Auto-stop** defaults to browser exit. You can set it to 15 minutes or one hour, or choose **Manually** to keep recording across browser sessions. Timed recordings stop at the deadline and leave the log available for review.
- Reproduce the issue, then choose **Stop recording** in **Logs** to inspect the results. **Clear log** removes the entries. Turning off **Enable logging** stops recording and hides the log while retaining your preferences.
- Open **Log settings** next to the size indicator to change the session limit (1, 2, 5, 10 or 20 MiB). The default is 5 MiB of uncompressed UTF-8 JSON, measured per entry. The log drops the oldest entries at the size limit or 20,000 entries, whichever comes first. Entries expire with the browser session. If compressed session storage fills up, a warning indicates that the log is only in worker memory.
- Scroll away from the newest entries to read older requests. Return to the newest edge to follow automatically. **Pause scrolling** holds the current view until you click **Resume following**. Recording continues in both cases.
- A reference such as `↳ #42` identifies a related failure, warning or filtering decision. Open **Related requests** to inspect that step. For example, a site lookup shows how many entries the helper returned, how many were filtered or merged and how many matched. Expand an entry to see its context, input and outcome. Select a step to follow its request chain. **JSON** shows the recorded fields and **Compare with** highlights changes. Use the up/down arrows to move between focused rows and Esc to close details.
- Press `/` to search. Combine a request chain, HTTP status and duration with `#42 http:5xx >250ms`. Exact filters include `http:503`, `method:GET`, `op:vault.sync`, `source:bitwarden`, `status:pending` and `level:WARN`. Double quotes match literal text.
- The worker uses OpenTelemetry locally. Use `trace:<id>` with the `traceId` from **JSON** to follow one operation across concurrent requests. Use `span:<id>` for one timed call. Shared reports retain local row numbers and parent relationships and omit these IDs.
- At **TRACE**, `GetLoginNamesForUrl` shows the returned, malformed, and parsed counts. Active site lookups can show up to 25 local login labels. Follow `apple.send` and `apple.reply` for delivery, `apple.join` or `apple.cached` for reuse, and `apple.merge` for filtering and deduplication. Password and code reads record availability and counts only.
- To investigate a missing fill, search for `menu.fill` or `shortcut.fill` and open the related requests. Look for the frame policy, vault read and page result. For a missing save prompt, start with `content.submitted`. A related `submission.http` records the observed HTTP rejection, while `save.unchanged` records the vault comparison. Use **TRACE** to include intermediate checks, then search for `level:TRACE` to isolate them.
- **Operation timings** shows calls, errors, P50, P95 and maximum duration for timed operations across all matching pages. Select an operation to narrow the results. **Fold repeated entries** groups adjacent identical events and background checks on the current page. Warnings and errors stay separate. Copies and downloads still include every matching entry.
- Local details can include web addresses (site, port and path), search terms, and usernames. Use **Download log** for a plain-text file or **Preview report** → **Download JSON** for a structured report. Copies and downloads remove local identifiers and include all matching pages. Screenshots of the local log can expose more information than a report. Keyward never uploads reports.

### Debug builds

In a debug build, expand an entry to see the module and function that recorded it. These source labels stay out of shared reports.

Run `pnpm build:debug` and load `.output/chrome-mv3-debug` to use **Protocol debug**. Run `pnpm test:debug` for unit tests and `pnpm test:e2e:debug` to build and test the extension with isolated browser profiles.

**Protocol debug** sends individual requests to the Apple Passwords helper. Open **Advanced** below the method to override the command, query ID, plaintext top-level url or reply settings. Commands 4 and 5 follow `body.URL` by default. Other templates omit the top-level url. Selecting a custom command opens these settings automatically. Its response view may show sensitive values. Keep it private.

## Suggestions and registration

Turn on **Prioritize frequently used logins on each site** in **Settings → General** to rank matches by recent and frequent fills. Each hostname and vault has its own order. Pin a login to keep it above learned suggestions. Turning the switch off clears the ranking data.

On supported HTTPS registration forms, focus the username field to preview a random name. Refresh to try another, then choose one to fill only that field. Generating a password also fills its confirmation.

In **Settings → Email aliases**, configure multiple forwarding services, plus addressing and a catch-all domain together. Choose a favorite under **Preferred for sign-ups**. The switches hide individual methods from sign-up suggestions without deleting their settings. In an email field, use the arrow to switch for this registration. Only the **Create and fill** action requests a forwarded alias. You can opt in to including the site’s domain when the service supports it. Enter the API key in Settings. Keyward keeps it in plain text in this browser profile, independently of your vaults. **Generator → Username** lets you choose a configured service independently of your sign-up preference.

Keyward reads common English and Chinese password requirements near the field. Use **Save rule** to keep the suggested settings for that hostname. Review or remove them in **Settings → Site rules**.

After a reload, focus the same field in the same tab to reuse a generated username, email alias or password for up to ten minutes. The × beside a recovery suggestion discards the whole draft. To remember which email method you last used on each website, enable that option in **Settings → Email aliases**. For a two-word random username, choose **Two words** in **Generator → Username**.

## Working with logins

Choose **Popup** (default) or **Side panel** under **Settings → General → Toolbar icon opens**. The panel follows the active tab in its own window. Settings open inside the panel. Use Back to return to your list or tool. When the panel is open in the same window, pairing Apple Passwords from a field menu temporarily covers the panel. Completing pairing or going back restores the previous screen. At 560 px or wider, select an item to open it beside the list. Narrower panels show the details on their own. Drag the divider to resize the panes or double-click it to reset. Switching back to **Popup** closes Keyward’s open panels.

In an unlocked Bitwarden account, choose **Add item** to save a card, identity or existing SSH key. Supply the public key and fingerprint separately if needed. The popup keeps unsaved structured fields in memory only. Save before switching item types or closing the popup.

See [Bitwarden folders, advanced search and feature coverage](BITWARDEN.md) for examples and current limits.

The **Last used** history icon beside a username identifies the account for the current tab’s multi-step sign-in for up to five minutes. Otherwise it shows the last fill for that hostname from per-site ranking or, if available, the recent fills list. Both history settings are optional. This badge does not confirm a successful sign-in.


- Press **Ctrl+Shift+Y** (Control on Mac) to search across vaults. In Passwords, type a website to look it up or filter the current site’s logins by username, email or nickname.
- In **This site**, when the same username appears once in each of several vaults, choose **Compare passwords**. Matching copies collapse until you expand them. Different passwords stay visible. Right-click a login to pin it.
- Open login details to add a local nickname, color or up to three shortcut URLs. Shortcuts leave matching unchanged. Google and GitHub logins can also link to passkey setup.
- Choose **Change password** in login details. In the tab that opens, select the current login, generate a password in the new-password field and submit the form. Confirm the update in Keyward after the site accepts it.
- After copying a secret, open the popup menu and choose **Clear clipboard now** to overwrite the current clipboard.

## Remembering a sign-in method

Turn on **Settings → General → Remember sign-in methods** to enable this feature. It is off by default. Choose a preferred badge corner in the same section. If Keyward detects a matching “Last used” label on the button, it leaves the site’s label alone. When nearby text or controls occupy that corner, Keyward tries another corner and hides the badge if none is clear. Turning it off hides badges and stops recording. **Clear all choices** removes remembered and preferred methods while keeping site exclusions.

Keyward marks the last sign-in method you selected on a site when it recognizes a single matching button. It recognizes common English and Chinese labels for passwords, passkeys, Google, Apple, Microsoft, GitHub, Facebook, Discord, WeChat and SSO. A selection can be remembered even if you cancel sign-in.

In the popup, open **Keyward menu → Sign-in method** to choose a fixed preference, clear the selection and resume automatic learning, or turn this feature off for the current origin. Keyward never clicks a sign-in button for you.

## Passkeys

Keyward can save ES256 passkeys to Bitwarden and offer them in the popup or inline menu. Choosing a passkey confirms user presence. Keyward leaves requests that require user verification to the browser, so a credential available only inside Keyward cannot be used for those requests. Keep another sign-in method available for sites that require verification.

The browser also handles cross-origin frames, automatic passkey upgrades, hardware-key requests, and unsupported extensions such as PRF and largeBlob. This applies to website passkeys. Signing into Bitwarden with a passkey uses the browser separately.

## Website compatibility

Right-click a field to correct its type or ignore it. In **Settings → Site rules**, change the field under its website or choose **Detect Automatically** to remove the correction. The same hostname can have separate corrections for different protocols and ports.

Full settings backups include corrections. To share site rules without field identifiers, choose **Export sites and rules**. Use **Export with field corrections** to move them to another browser. Importing a file that includes corrections replaces your existing corrections after confirmation.

See [website compatibility](src/lib/site-data/README.md) to contribute a field detection fix or refresh the bundled Apple data.

## Privacy

Keyward sends nothing to its developer. [PRIVACY.md](PRIVACY.md) describes what it handles and where the data goes.

## License

Keyward's source code is licensed under the [MIT License](LICENSE).

Built artifacts bundle `@bitwarden/sdk-internal` (GPL-3.0) and site rules from Apple's `password-manager-resources` ([MIT License](src/lib/site-data/LICENSE.apple.md)). The store package lists every bundled component with its license in `THIRD_PARTY_NOTICES.md`.
