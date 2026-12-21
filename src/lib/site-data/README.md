# Website compatibility

## Field detection

[site-fixes.json](site-fixes.json) ships with the extension. Right-click corrections take priority over these hints. If a hint has no usable match, Keyward uses ordinary detection. In **Settings → Site rules**, look up a host to switch its built-in field fixes off or back on. The switch affects that host only. Scan limits and manual corrections remain in effect.

For a reproducible exception, use the narrowest host and path that cover the affected form. For example, a two-step sign-in could identify its first field like this.

```json
{
  "domain": "accounts.example.com",
  "pathPrefix": "/sign-in",
  "fields": {
    "username": ["input[id=\"account\"]", "input[name=\"identifier\"]"]
  }
}
```

- A domain also covers its subdomains. A path matches itself and child paths, excluding queries and fragments. More specific domains win, then longer paths, per role.
- Each role accepts up to five selectors. In each form the first selector with exactly one eligible input wins. The roles are `username`, `currentPassword`, `newPassword`, and `code`. Use `unknown` to exclude every matching input. A password hint requires a password input.
- Use stable attributes. The [format check](../site-fixes.test.ts) restricts selectors, properties and limits. No script hooks or URL regular expressions. All sites use the same fill code.
- Include a small synthetic form in [the tests](../../content/site-fixes.test.ts). Cover the failure, an unrelated input and a selector miss. Use fictional values and remove account identifiers, session data and URL parameters. Run `pnpm check` and `mise run corpus`.

## Apple data

Run `mise run site-data` to refresh the four JSON files and license from one revision of [Apple Password Manager Resources](https://github.com/apple/password-manager-resources). The change pages and appended-code list were introduced from [revision c82a0d0](https://github.com/apple/password-manager-resources/tree/c82a0d0e1cc137568ba49e79a214a936c3d5bcb3/quirks). Review the diff and run `pnpm check` before committing. No runtime downloads are needed.

Password generation and shared credentials use separate lists. The security checkup accepts HTTPS change pages within the same registrable domain and otherwise uses the original host's `/.well-known/change-password`. On listed sites where a code follows the password, automatic submission defaults to off. An explicit site or shared rule still wins. On ordinary sign-in, a known password followed by 6–8 digits suppresses the update prompt. Keyward never shortens a submitted password for storage.
