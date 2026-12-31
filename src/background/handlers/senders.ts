import type { Sender } from "@/lib/messaging"

/** Bind each request to its allowed extension contexts. The router checks the sender before dispatch. */
function permit(...allow: Sender["kind"][]) {
  Object.freeze(allow)
  function bind<Payload, Result>(
    handle: (payload: Payload, sender: Sender) => Result,
  ) {
    return { allow, handle }
  }

  /** Await the whole operation before acknowledging it. Failures must reach the caller. */
  bind.ack = <Payload>(
    run: (payload: Payload, sender: Sender) => Promise<unknown>,
  ) =>
    bind(async (payload: Payload, sender) => {
      await run(payload, sender)
      return null
    })
  return bind
}
export const popupOnly = permit("popup")
export const menuOnly = permit("menu")
export const contentOnly = permit("contentScript")
export const promptOnly = permit("savePrompt")
export const optionsOnly = permit("options")
export const welcomeOnly = permit("welcomePage")
export const connectPages = permit("popup", "options")
export const setupPages = permit("options", "welcomePage")
export const signInPages = permit("popup", "options", "welcomePage")
export const pairingPages = permit(
  "popup",
  "options",
  "connectPage",
  "welcomePage",
)
