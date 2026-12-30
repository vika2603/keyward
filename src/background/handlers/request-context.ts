import type { Sender } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import { type MenuSession, menuSessions } from "../overlays"
import { activeTab, sendToFrame, webPage } from "../page"

/** The senders the toolbar popup's requests come from. */
export const popupOnly = ["popup"] as const
/** The pages that connect vaults: the popup and the options page. */
export const connectPages = ["popup", "options"] as const
/** The pages that sign in to Bitwarden: those that connect vaults, and the welcome page. */
export const signInPages = [...connectPages, "welcomePage"] as const

export function tabFrame(sender: Sender): { tabId: number; frameId: number } {
  if (sender.tab?.id === undefined || sender.frameId === undefined) {
    throw new VaultError("The request has no tab", "forbidden")
  }
  return { tabId: sender.tab.id, frameId: sender.frameId }
}

export async function closeMenu(
  session: MenuSession,
  focusField = false,
  parentId?: number,
): Promise<void> {
  const { tabId, frameId, token } = session
  await menuSessions.dismiss(tabId, frameId, token)
  await sendToFrame(
    tabId,
    frameId,
    {
      type: "menu.close",
      token,
      ...(focusField ? { focusField: true } : {}),
    },
    parentId,
  ).catch(() => {})
}

export async function activePage(sender?: Sender): Promise<{
  tabId: number | undefined
  page: URL | null
}> {
  const tab = await activeTab(sender?.panelWindowId)
  return { tabId: tab?.id, page: webPage(tab?.url) }
}

export async function activeHost(sender: Sender): Promise<string | null> {
  return (await activePage(sender)).page?.hostname ?? null
}
