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

## Suggestions and registration

Turn on **Prioritize frequently used logins on each site** in **Settings → General** to rank matches by recent and frequent fills. Each hostname and vault has its own order. Pin a login to keep it above learned suggestions. Turning the switch off clears the ranking data.

On supported HTTPS registration forms, focus the username field to preview a random name. Refresh to try another, then choose one to fill only that field. Generating a password also fills its confirmation.

In **Settings → Email aliases**, configure multiple forwarding services, plus addressing and a catch-all domain together. Choose a favorite under **Preferred for sign-ups**. The switches hide individual methods from sign-up suggestions without deleting their settings. In an email field, use the arrow to switch for this registration. Only the **Create and fill** action requests a forwarded alias. You can opt in to including the site’s domain when the service supports it. Enter the API key in Settings. Keyward keeps it in plain text in this browser profile, independently of your vaults. **Generator → Username** lets you choose a configured service independently of your sign-up preference.

Keyward reads common English and Chinese password requirements near the field. Use **Save rule** to keep the suggested settings for that hostname. Review or remove them in **Settings → Site rules**.

After a reload, focus the same field in the same tab to reuse a generated username, email alias or password for up to ten minutes. The × beside a recovery suggestion discards the whole draft. To remember which email method you last used on each website, enable that option in **Settings → Email aliases**. For a two-word random username, choose **Two words** in **Generator → Username**.

## Working with logins

- Press **Ctrl+Shift+Y** (Control on Mac) to search across vaults. Search Passwords by website.
- In **This site**, when the same username appears once in each of several vaults, choose **Compare passwords**. Matching copies collapse until you expand them. Different passwords stay visible. Right-click a login to pin it.
- Open login details to add a local nickname, color or up to three shortcut URLs. Shortcuts leave matching unchanged. Google and GitHub logins can also link to passkey setup.
- Choose **Change password** in login details. In the tab that opens, select the current login, generate a password in the new-password field and submit the form. Confirm the update in Keyward after the site accepts it.
- After copying a secret, open the popup menu and choose **Clear clipboard now** to overwrite the current clipboard.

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
