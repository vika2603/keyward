## Website and sign-in step

Give the host and public path. Omit URL parameters, account details and credentials.

## Expected and observed field behavior

Describe the affected field, why general detection misses it and which nearby fields should stay unchanged.

## Verification

- [ ] Used the narrowest host and path, with stable selectors from the [field fix format](../../src/lib/site-data/README.md).
- [ ] Added a synthetic form regression test covering the match and the fallback.
- [ ] Ran `pnpm check` and `mise run corpus`.
