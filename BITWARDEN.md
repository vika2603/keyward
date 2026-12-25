# Bitwarden browser extension coverage

This checklist compares Keyward with the [Bitwarden browser extension](https://bitwarden.com/help/getting-started-browserext/). Coverage refers to Keyward's Bitwarden accounts. Desktop agents, the web admin console and mobile clients have separate capabilities. Some official features depend on a subscription, server version or organization policy.

## Working with folders

- Open **Folders → Create folder**. Choose **Nest folder under** to pick an existing parent, or leave it at **Top level**. A slash in the name can also define a path.
- **All items** lists personal folders above unfiled items. Folders start collapsed. Keyward remembers expanded folders by account and folder ID. Search and item-type filters show flat results. Clear search to return to the previous position.
- Use **Folder options** to expand or collapse all branches. Accounts with shared collections can also group by collection.
- In **All items**, hover over a personal folder and use the folder-plus button. Right-click a saved folder and choose **Add item** to start a new item there. A parent inferred from a path can have children even when it has no folder ID to store items in.
- The number beside a folder counts the items in its subtree in the current view. Folders stay visible when collapsed or empty. Renaming a parent preserves the stored paths of its children, as described in [My Folders](https://bitwarden.com/help/folders/).
- When editing an item, choose the button beside **Folder** to create and select a folder. The folder is saved immediately. Canceling the item leaves the folder in the vault. For more than eight folders the picker searches full paths.
- In the item list, use Ctrl-click (⌘-click on Mac) to select individual items, or Shift-click for a range. Right-click a selected item to move the selection or change favorites. Undo applies to the items changed by that operation. Selection stays within an account.

## Finding items

Basic search includes item IDs. Start a query with `>` to use [Lunr search](https://bitwarden.com/help/searching-vault/) on supported active Bitwarden items.

| Example | Result |
| --- | --- |
| `>login.username:*@example.com` | Usernames ending in the given domain |
| `>+name:router +folder:*lab` | Items matching both the name and folder conditions |
| `>+notes:invoice -name:archive` | A notes term with an excluded name |
| `>login.uris:portal.example.com` | A saved URI hostname |
| `>attachments:receipt.pdf` | A decrypted attachment name |
| `>name:server~1` | Names within one edit of the search term |

The index is built in memory for each unlocked snapshot. It covers short IDs, organization IDs, names, subtitles, usernames, URI hosts, notes, custom field names and text values, attachment names and folder paths. Passwords, hidden field values, TOTP keys, passkey material and all structured card, identity and SSH fields stay outside the index. Re-prompted entries also exclude their notes, custom fields and file names. Incomplete queries can return no matches. Keyward limits wildcard and fuzzy expansion to keep the background process responsive. Search ranking and tokenization may differ from Bitwarden.

## Feature checklist

| Area | Available in Keyward | Remaining work or validation |
| --- | --- | --- |
| Accounts | Multiple accounts, US/EU and self-hosted servers, master password, supported passkeys, offline access after sync | Verify enterprise SSO, trusted devices, PIN and desktop biometric integration independently |
| [Vault items](https://bitwarden.com/help/managing-items/) | Logins, secure notes, cards, identities, SSH keys, custom fields, password history, favorites, clone, archive, trash and restore | SSH key generation, derivation of public keys and fingerprints, and agent integration remain unavailable |
| [Cards and identities](https://bitwarden.com/help/auto-fill-card-id/) | Login and verification-code filling | Add card and identity field detection, preview and explicit fill flows |
| [Folders](https://bitwarden.com/help/folders/) and collections | Personal folders, nested paths, organization and collection filtering, item moves, undo | Keyward currently includes descendants when filtering a parent. Verify direct-only search and shared-folder behavior separately |
| [Search](https://bitwarden.com/help/searching-vault/) | Basic and scoped search for supported active items | Compare matching and ranking against a shared fixture, including multilingual content |
| [File attachments](https://bitwarden.com/help/attachments/) | Search and view names. Cross-vault copies omit files and disclose that limitation. Cross-vault moves are blocked and batch migration skips attached items | Authenticated download, upload, deletion, file size and quota handling, and lossless transfers |
| [Send](https://bitwarden.com/help/create-send/) | No native Send workflow | Text, file and vault-item sharing, access controls, expiration, revocation and policy checks |
| [Browser health reports](https://bitwarden.com/help/browser-extension-vault-health-reports/) | Local weak and reused password checks, HTTP warnings, cross-vault conflicts and breach checks | Compare account scope, exclusions, counts and remediation flows |
| Passkeys and autofill | ES256 website passkeys, native fallback, login suggestions, TOTP, save prompts, domain rules and field corrections | Validate platform and enterprise restrictions. See [passkey limits](README.md#passkeys) |
| Data portability | Cross-account item and folder migration, settings and site-rule exports | Native vault import/export interoperability needs separate round-trip tests. Settings exports do not contain vault items |

## Regression coverage

The popup and mock-server checks live in `e2e/04-popup-crud-and-folders.e2e.test.ts`, `e2e/07-ui-layout.e2e.test.ts` and `e2e/09-vault-data.e2e.test.ts`. Search and transfer unit tests exercise encrypted input, re-prompt restrictions, invalid queries, partial transfers and source preservation. These tests do not certify behavior against every Bitwarden deployment.
