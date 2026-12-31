/** How an entry's saved web address is compared with the page. Values follow Bitwarden's URI match types. */
export const MatchType = {
  Domain: 0,
  Host: 1,
  StartsWith: 2,
  Exact: 3,
  RegularExpression: 4,
  Never: 5,
} as const
export type MatchType = (typeof MatchType)[keyof typeof MatchType]

export function isMatchType(value: unknown): value is MatchType {
  return Object.values(MatchType).some((type) => type === value)
}

/**
 * When the in-page menu opens: on a field's focus, on a click on its icon, or never, which leaves
 * the fields without the icon and filling to the toolbar button, the shortcut and the context menu.
 */
const MENU_TRIGGERS = ["click", "focus", "off"] as const
export type MenuTrigger = (typeof MENU_TRIGGERS)[number]

export function isMenuTrigger(value: unknown): value is MenuTrigger {
  return MENU_TRIGGERS.some((trigger) => trigger === value)
}

export const LOG_LEVELS = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR"] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export const DEFAULT_LOG_MB = 5
export const LOG_CAPACITIES: readonly number[] = [1, 2, DEFAULT_LOG_MB, 10, 20]
export function isLogCapacity(value: unknown): value is number {
  return typeof value === "number" && LOG_CAPACITIES.includes(value)
}
