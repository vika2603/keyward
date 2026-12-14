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
| Main action and active controls · `brand` | `#FF642C` | `#FF713D` | The highest priority action |
| Action text · `brand-foreground` | `#17181B` | `#17181B` | Text and icons on the main action |
| Active ink · `brand-ink` | `#B63608` | `#FF9266` | Active navigation, keyboard focus and fine lines |
| Tint · `accent` | `#FFF3EC` | `#382720` | Selected tabs, navigation and highlighted items |
| Surface · `background` | `#FFFFFF` | `#17181B` | The reading surface |
| Canvas · `canvas` | `#F5F6F8` | `#101114` | Behind settings and detail sections |
| Ink · `foreground` | `#17181B` | `#FAFAFA` | Account names and labels |
| Secondary text · `muted-foreground` | `#66686F` | `#AFAFB6` | Site names, counts and hints |
| Hairline · `border` | `#E3E4E7` | `#35363B` | Separation inside a group |

Give one action the strongest emphasis in each task. In the list it is **Add item**. In the generator it is **Copy**. Use the same orange fill for enabled switches, checked boxes, the filled length of a slider and the toolbar count. Keep inactive tracks neutral. Use a warm tint and dark orange text on light surfaces, or a dark tint and light orange text on dark surfaces, for the selected tab or menu item. Keep the check, thumb position or underline visible so selection never depends solely on color. Preserve each provider's own logo colors.

Use the separate destructive style for irreversible actions, name the consequence and keep Cancel focused in the confirmation. A successful copy gets a check mark and an announcement. Password strength always has a text label. Teal digits and ochre symbols distinguish characters in a revealed secret.

## Type and spacing

- Set **Keyward** in Geist at 18 px, weight 650, with −0.045 em tracking. Preserve the spelling and capitalization in every language.
- Use Geist with system fallbacks for controls and account data. Use 16 px semibold for the site, 14 px medium for the account and 12 px for its supporting line. Use Geist Mono for generated values and codes.
- Start the search field, site heading and account text on a 16 px margin in the 380 px popup. Use a 4 px spacing rhythm. Reserve the right edge for actions. Hovering should never move or cover the name.
- Separate accounts with space and vaults with a labeled rule. Use one surface for related controls. Keep individual rows flat.

## Behavior and voice

1. **Show the destination.** For a single site, show its hostname and icon once and lead each row with the username. Across sites, lead with the item name and its cached favicon. A globe or an initial works when the browser has no icon.
2. **Keep frequent paths short.** Search is ready on open. Down moves to a result, Enter opens it, and / returns from a row to search. In an input, / stays literal. Escape clears a query before closing the popup.
3. **Say what changes.** Use the verb and object where the action could be ambiguous. Keep account names in accessible copy labels. Name the affected vault when several are available.
4. **Respect the page.** Field icons and menus should occupy only the space needed to select a login. Never fetch a remote favicon for decoration. Keep hidden secrets masked.

## Review a change

Use the [layout walk](e2e/07-ui-layout.e2e.test.ts) with simulated accounts. Inspect the English light and Chinese dark screenshots at actual size. Check a long username, compact rows, locked vaults, keyboard focus, an empty search, a maximum-length password and the last option beneath it. Verify that the site and account remain distinguishable without relying on color.
