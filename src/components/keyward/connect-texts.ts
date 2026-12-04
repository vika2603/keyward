import { t } from "@/lib/i18n"
import type { ProviderKind, VaultInfo } from "@/lib/providers/types"

type ClosedVault = VaultInfo & { keepsPageLogins?: boolean }

interface ConnectTexts {
  title: string
  details: string[]
}

const CONNECT_TEXTS: Record<
  ProviderKind,
  (vault: ClosedVault) => ConnectTexts
> = {
  apple: (vault) => ({
    title: t("popup.main.pairApple"),
    details: [
      vault.keepsPageLogins
        ? t("popup.main.pairAppleHasLogins")
        : t("popup.main.pairAppleDetail"),
    ],
  }),
  bitwarden: (vault) => ({
    title: t("popup.main.unlockBitwarden"),
    details: vault.labelLines ?? [vault.label],
  }),
}

/**
 * What a vault that is not open yet asks the user for: a title and the lines under it. A vault known
 * to keep logins for the page says so instead of how to pair.
 */
export function connectTexts(vault: ClosedVault): ConnectTexts {
  if (vault.needsSetup)
    return {
      title: t("pairing.setUp.title"),
      details: [t("vault.setUpDetail")],
    }
  return CONNECT_TEXTS[vault.kind](vault)
}
