# Keyward privacy policy

Effective 25 December 2026.

Keyward is a browser extension that fills, generates and saves passwords with the vaults you connect to it: the Passwords app on your Mac and Bitwarden accounts. Keyward's developer runs no server. Keyward sends nothing to the developer, contains no analytics or advertising, and does not sell or share your data.

## Your vaults

Keyward reads logins, verification codes, secure notes, cards, identities and SSH keys from the vaults you connect, and writes to them only when you save, edit or delete an item.

- **Passwords.** Keyward exchanges data with the Passwords helper that comes with macOS, on your Mac, through the browser's native messaging. It sends none of this data over the network.
- **Bitwarden.** Keyward signs in to the server you choose (bitwarden.com, bitwarden.eu or a self-hosted server) with your email address and master password, or with a passkey set up for the account. Keyward asks for a passkey, including one used for two-step login, in a small window of that server's web vault and sends the passkey's response to that server; the key a passkey provides for decrypting the vault stays on your device. Keyward downloads your encrypted vault and decrypts it on your device; items you save or change are encrypted on your device before they are sent to that server. The server's handling of your data is governed by Bitwarden's privacy policy or, for a self-hosted server, by its operator.

Advanced Bitwarden search builds an in-memory index on this device. It includes attachment names for accessible items. It excludes structured card, identity and SSH key fields, passwords, hidden field values and the notes, custom fields and attachment names of items protected by a master password re-prompt. Keyward does not download attachment contents.

## Web pages

To find sign-in and sign-up forms and to offer the matching logins, Keyward reads the address of the page you are on and the fields of its forms. It fills a login only after you choose one, and only into a page whose site the login belongs to. When you submit a form, Keyward reads the username and password you entered so that it can offer to save them, and keeps them in session storage only for that offer. When you choose "Set up verification code" on a QR code or link, Keyward reads that code or link to add a verification code to a login. When a site asks for a login through the browser's own sign-in dialog, Keyward reads the site's address to list its logins, sends the login you choose or type in Keyward's popup to that site only, and offers to save a typed login in the same way once the site accepts it. Site icons come from the browser's own icon cache.

## Data kept in the browser

Keyward keeps the following in the browser's extension storage on your device:

- Your settings, including any per-site rules you add. The popup remembers the account and folder IDs of expanded personal folders and whether you group items by collection.
- Sign-in method hints are off by default. If you turn them on in General settings, Keyward keeps the most recent recognized choice or your fixed preference under a local fingerprint of the page origin. The hint records no account identifier, password, URL path or OAuth token. A site may infer the choice from the position of the badge. In the popup menu, choose **Sign-in method** to clear the choice or turn hints off for this origin. Turning hints off replaces the choice with a disabled flag.
- Field corrections you choose, stored with the page origin, input type and the IDs and names of the input and form. For fields without a stable ID or name, Keyward can store a fingerprint of the page path and a field hint (test ID, accessible label, placeholder or autocomplete type). The field value is excluded. Edit or reset corrections in Site rules. A full settings export includes corrections. When exporting only site rules, you can choose whether to include corrections. Turning off built-in field fixes stores just the hostname locally until you turn them back on. A pin stores a local fingerprint of the site hostname, vault ID and item ID. Unpin the login to remove it.
- A temporary draft of generated registration values you fill, including the password, in browser session storage. Recovery is limited to the same tab, origin and page path for ten minutes. Keyward clears the draft when you discard it, save the login or close the tab. Generator history is separate. For a password change, the tab, site, vault and login identifiers guide suggestions for up to ten minutes and are cleared on save or tab close.
- Optional local login nicknames, colors and shortcut URLs stored unencrypted with Bitwarden account and item IDs or a fingerprint of the Passwords login identifier. Clear the values in login details to remove them. Explicit password comparisons run locally and do not save the compared passwords.
- If you choose to remember alias methods, up to 200 hostnames and their last used methods are kept locally. Turning this option off clears the list.
- Temporary pauses, stored for the browser session with the hostname and either an expiry time or a tab ID.
- Optional per-site login ranking keeps up to 256 fingerprints of hostname, vault and item identifiers with a weighted fill count and last fill time on this device. A separate hostname fingerprint identifies the last account filled on each site for the Last used badge. Entries unused for 90 days are ignored and pruned on the next fill. Turning ranking off clears this data.
- If you enable Recently used, Keyward remembers that choice on this device. The last ten distinct accounts filled are kept in session storage with the hostname, username, vault ID and item ID. This list excludes passwords and verification codes. Locking a vault removes its entries. Clearing the list, turning the feature off or ending the browser session removes all entries.
- For each Bitwarden account: the email address, the server address, the name you gave it, the encrypted vault sync payload (for offline unlock), and the account key and sign-in token in encrypted form, which can be used only with your master password or a passkey set up to unlock that account. Also a random device identifier that Bitwarden servers require.
- Your generator options.
- The generator history: the 200 passwords, passphrases and usernames generated most recently, each with the site it was generated on and the time. It is stored unencrypted, so that a password generated but not yet saved to a vault outlasts a browser restart, and kept until you clear it in the generator or remove the extension.
- For email forwarding, Keyward stores each service’s API key, domain and server address in plain text in the extension’s local storage on this device. These settings remain available when vaults are locked or signed out. Anyone with access to the extension’s stored data can read the key. Clear the key in Settings → Email aliases to remove it.

Unlocked keys, access tokens, the Passwords session and popup view cache are kept only in memory or in session storage, which the browser clears when it closes.

## Optional external requests you trigger

Keyward never contacts third-party services in the background. It sends a request outside your configured password vault only when you explicitly click to use one of these optional features:

- **Forwarded email aliases.** When you configure an API key and click to generate a forwarded email alias, Keyward sends an alias-creation request directly to the service you selected (SimpleLogin, Addy.io, Fastmail Masked Email, Firefox Relay, DuckDuckGo Email Protection, or ForwardEmail), with the active site's hostname only if you enable that option for the service.
- **On-demand password breach check.** When you click to check a password for known breaches, Keyward hashes the password locally with SHA-1 and sends only the first 5 hexadecimal characters of the hash to `api.pwnedpasswords.com` (with `Add-Padding: true`) using k-anonymity. Your password and full hash never leave your device. Password strength scoring (`zxcvbn`) runs entirely locally.

## Browser settings and the clipboard

While Keyward offers to save passwords, it turns off the browser's own offer, so that a submitted form brings up one prompt rather than two; you can give the setting back to the browser in Keyward's settings. When you copy a password, code or other secret, Keyward overwrites the clipboard after the time set in its settings, 30 seconds by default. **Clear clipboard now** overwrites the current clipboard without reading it, even if you copied something else since then.

## Removing your data

Signing out of a Bitwarden account in Keyward's settings removes what Keyward keeps for it. Removing the extension makes the browser delete all of Keyward's storage. The file that the Passwords setup command writes, which lets the browser start the Passwords helper for Keyward, can be removed with the removal command in Keyward's settings.

## Changes and contact

Changes to this policy are published in this file at https://raw.githubusercontent.com/vika2603/keyward/main/PRIVACY.md. Questions can be asked at https://github.com/vika2603/keyward/issues.
