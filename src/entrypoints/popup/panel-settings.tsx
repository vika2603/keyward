import { useContext, useEffectEvent, useLayoutEffect, useRef } from "react"
import { t } from "@/lib/i18n"
import { CLOSE_PANEL_SETTINGS, PANEL_SETTINGS_READY } from "@/lib/side-panel"
import { BackActionContext } from "./header"
import { PairingActive } from "./panel-pairing"

/** Keep the options document's own sender identity, navigation and lazy-loaded code. */
export function PanelSettings(props: {
  hash: string
  visible: boolean
  onReady: () => void
  onBack: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const backAction = useContext(BackActionContext)
  const pairing = useContext(PairingActive)
  const previousFocus = useRef<HTMLElement | null>(null)
  const leave = useEffectEvent(props.onBack)
  const ready = useEffectEvent(props.onReady)
  useLayoutEffect(() => {
    const back = () => leave()
    const receive = (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== location.origin
      )
        return
      if (event.data === CLOSE_PANEL_SETTINGS) back()
      if (event.data === PANEL_SETTINGS_READY) ready()
    }
    if (backAction) backAction.current = back
    window.addEventListener("message", receive)
    return () => {
      window.removeEventListener("message", receive)
      if (backAction?.current === back) backAction.current = null
    }
  }, [backAction])
  useLayoutEffect(() => {
    const node = frame.current
    if (!props.visible || !node) return
    // The modal restores the frame itself. Preserve the control inside it too.
    if (pairing) {
      previousFocus.current =
        node.contentDocument?.querySelector<HTMLElement>(":focus") ?? null
      return
    }
    const field = previousFocus.current
    previousFocus.current = null
    if (field?.isConnected) field.focus({ preventScroll: true })
    else node.contentWindow?.focus()
  }, [props.visible, pairing])
  return (
    <iframe
      ref={frame}
      title={t("popup.settings")}
      className="absolute inset-0 h-full w-full border-0 bg-background"
      style={{ visibility: props.visible ? "visible" : "hidden" }}
      inert={!props.visible}
      src={browser.runtime.getURL(`/options.html?panel#${props.hash}`)}
    />
  )
}
