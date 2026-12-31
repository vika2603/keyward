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

/** Every overlay action must claim its own frame's session before using request fields. */
export function overlay<Session>(
  kind: "menu" | "savePrompt",
  sessions: { claim(sender: Sender, token: unknown): Promise<Session> },
) {
  const allowed = permit(kind)
  type Action<P, R> = (session: Session, input: P, sender: Sender) => Promise<R>
  function claim<P extends { token?: unknown }, R>(run: Action<P, R>) {
    return async (input: P, sender: Sender) =>
      run(await sessions.claim(sender, input.token), input, sender)
  }
  const bind = <P extends { token?: unknown }, R>(run: Action<P, R>) =>
    allowed(claim(run))
  bind.ack = <P extends { token?: unknown }>(run: Action<P, unknown>) =>
    allowed.ack(claim(run))
  return bind
}

export const popupOnly = permit("popup")
export const contentOnly = permit("contentScript")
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
