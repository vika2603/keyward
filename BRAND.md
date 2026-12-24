# Keyward

<img src="public/icon/96.png" alt="Two white dots and a tilted orange asterisk on a charcoal square" width="64" height="64">

## Twist

Two equal dots and a six-arm asterisk form a short masked password. Keep both dots on the same centerline. The asterisk turns 16° clockwise and has even strokes with slightly rounded ends. Leave the mark still.

Use the [square icon](src/assets/icon.svg) in sign-in fields, settings and onboarding. Its intrinsic size is 18 px for fields. The [popup mark](src/assets/mark.svg) sits directly beside **Keyward** without a tile. Its host image sets the color scheme so the dots remain visible even when the extension theme differs from the system theme.

Use the [small drawing](src/assets/icon-16.svg) for the [16 px toolbar export](public/icon/16.png). Its wider spacing and heavier strokes keep the dots distinct. Rasterize the square icon at 32, 48, 96 and 128 px for [Chrome](public/icon). Check both 16 and 32 px on light and dark toolbars.

## Charcoal, white and signal orange

Keep the tile charcoal (`#17181B`), the dots white and the asterisk orange (`#FF642C`). On a bare light surface use charcoal dots and a slightly deeper orange (`#FF571E`). Use the semantic tokens in [tailwind.css](src/assets/tailwind.css) for controls.

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| Signal orange · `brand` | `#FF642C` | `#FF713D` | Brand details and small indicators |
| Active ink · `brand-ink` | `#A83F16` | `#F9A07B` | Labels and icons on tinted controls |
| Tint · `accent` | `#FFF3EC` | `#382923` | Primary actions, selected tabs and highlighted items |
| Tint border · `accent-border` | `#F2CDBB` | `#734631` | Selected segments and enabled switch tracks |
| Focus · `ring` | `#C4663E` | `#E8916A` | Keyboard focus and enabled switch thumbs |
| Surface · `background` | `#FFFFFF` | `#17181B` | The reading surface |
| Canvas · `canvas` | `#F5F6F8` | `#101114` | Behind settings and detail sections |
| Ink · `foreground` | `#17181B` | `#FAFAFA` | Account names and labels |
| Secondary text · `muted-foreground` | `#66686F` | `#AFAFB6` | Site names, counts and hints |
| Hairline · `border` | `#E3E4E7` | `#35363B` | Separation inside a group |

Use a warm tint and contrasting orange text for the main action, such as **Add item** in the list or **Copy** in the generator. Deepen the tint on hover and press with `accent-hover` and `accent-pressed`. Keep the other actions neutral.

Show the selected tab as a rounded, tinted segment on a neutral track. Keep the selection border visible when keyboard focus moves away. Use the same tint for checked boxes and enabled switches. The check mark and thumb position make the state visible without relying on color. Preserve each provider's own logo colors.

Use the separate destructive style for irreversible actions, name the consequence and keep Cancel focused in the confirmation. A successful copy gets a check mark and an announcement. Password strength always has a text label. Teal digits and ochre symbols distinguish characters in a revealed secret.

## Type and spacing

- Set **Keyward** in Geist at 18 px, weight 650, with −0.045 em tracking. Preserve the spelling and capitalization in every language.
- Use Geist with system fallbacks for controls and account data. Use 16 px semibold for the site, 14 px medium for the account and 12 px for its supporting line. Use Geist Mono for generated values and codes.
- Line up the popup's surfaces on a 16 px margin: the search field, the tabs, a highlighted row, a form field and the last button of the toolbar share their left and right edges. Start the icons of rows and the headings above them 8 px further in, and the search text in the column of the item names. Use a 4 px spacing rhythm. Reserve the right edge for actions. Hovering should never move or cover the name.
- Separate accounts with space and vaults with a labeled rule. Use one surface for related controls. Keep individual rows flat.

## Behavior and voice

1. **Show the destination.** In **This site**, lead with the username and keep the saved hostname beneath it so people can distinguish subdomains. Across sites, lead with the item name and its cached favicon. A globe or an initial works when the browser has no icon.
2. **Keep frequent paths short.** Search is ready on open. Down moves to a result, Enter opens it, and / returns from a row to search. In an input, / stays literal. Escape clears a query before closing the popup.
3. **Say what changes.** Use the verb and object where the action could be ambiguous. Keep account names in accessible copy labels. Name the affected vault when several are available.
4. **Keep the view steady.** While the next content loads, keep the last one in place and out of reach, and show a placeholder only when it takes a moment. Fold and unfold with one motion.
5. **Respect the page.** Field icons and menus should occupy only the space needed to select a login. Never fetch a remote favicon for decoration. Keep hidden secrets masked.

## Review a change

Use the [layout walk](e2e/07-ui-layout.e2e.test.ts) with simulated accounts. Inspect the English light and Chinese dark screenshots at actual size. Check a long username, compact rows, locked vaults, keyboard focus, an empty search, a maximum-length password and the last option beneath it. Verify that the site and account remain distinguishable without relying on color.
