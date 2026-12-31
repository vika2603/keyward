import {
  createContext,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  type PairingMenu,
  PairingMenuContext,
} from "@/components/keyward/pairing-menu"
import { isRecord } from "@/lib/guards"
import { t } from "@/lib/i18n"
import { PAIR_IN_PANEL, panelWindowId } from "@/lib/side-panel"
import { ConnectView } from "./connect-view"
import { BackActionContext } from "./header"

export const PairingActive = createContext(false)

/** Keep the workspace mounted, including the options iframe, its filters and scroll position. */
export function PanelPairing({
  alreadyPairing,
  children,
}: {
  alreadyPairing: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState<PairingMenu | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    let windowId: number | undefined
    void panelWindowId?.then((id) => {
      windowId = id
    })
    const receive = (
      message: unknown,
      sender: Browser.runtime.MessageSender,
      reply: (accepted: boolean) => void,
    ) => {
      if (
        sender.id !== browser.runtime.id ||
        sender.tab ||
        sender.documentId ||
        !isRecord(message) ||
        message.type !== PAIR_IN_PANEL ||
        windowId === undefined ||
        message.windowId !== windowId ||
        document.visibilityState !== "visible"
      )
        return false
      const { tabId, documentId } = message
      // Repeated offers share the current dialog. Only the initiating menu
      // may forward keystrokes for an in-progress pairing.
      if (typeof tabId === "number" && typeof documentId === "string")
        setMenu((current) => current ?? { tabId, documentId })
      if (!alreadyPairing) setOpen(true)
      reply(true)
      return false
    }
    browser.runtime.onMessage.addListener(receive)
    return () => browser.runtime.onMessage.removeListener(receive)
  }, [alreadyPairing])
  useLayoutEffect(() => {
    const node = dialog.current
    if (!open || !node) return
    document.activeViewTransition?.skipTransition()
    node.showModal()
    return () => node.close()
  }, [open])
  useEffect(() => {
    if (!open && !alreadyPairing) setMenu(null)
  }, [open, alreadyPairing])
  const close = () => {
    setMenu(null)
    setOpen(false)
  }
  return (
    <>
      <PairingMenuContext value={alreadyPairing && !open ? menu : null}>
        <PairingActive value={open}>{children}</PairingActive>
      </PairingMenuContext>
      {open && (
        <dialog
          ref={dialog}
          aria-label={t("pairing.title")}
          onCancel={close}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.stopPropagation()
          }}
          className="pairing-surface fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-background p-0 text-foreground open:flex open:flex-col"
        >
          <PairingMenuContext value={menu}>
            <BackActionContext value={null}>
              <ConnectView kind="apple" onBack={close} onDone={close} />
            </BackActionContext>
          </PairingMenuContext>
        </dialog>
      )}
    </>
  )
}
