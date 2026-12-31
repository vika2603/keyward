/**
 * Typed request/response messaging between extension contexts and the background service worker.
 * Each request lists which senders may use it: web pages can talk to content scripts and can
 * embed the two web-accessible pages, so those senders only reach the requests made for them.
 */

import type { ErrorCode } from "./error-codes"
import { isRecord } from "./guards"
import { SIDE_PANEL_PATH } from "./side-panel"

type SenderKind =
  | "popup"
  | "options"
  /** The in-page menu, an extension page inside a web page. */
  | "menu"
  /** The save prompt, an extension page inside a web page. */
  | "savePrompt"
  /** The page that connects Passwords. */
  | "connectPage"
  /** The page a new install opens, which connects the first vaults. */
  | "welcomePage"
  | "contentScript"

const PAGE_KINDS: Record<string, SenderKind> = {
  "/popup.html": "popup",
  [SIDE_PANEL_PATH]: "popup",
  "/options.html": "options",
  "/inline-menu.html": "menu",
  "/save-prompt.html": "savePrompt",
  "/connect-passwords.html": "connectPage",
  "/welcome.html": "welcomePage",
}

interface Envelope {
  panelWindowId?: number
  keyward: 1
  type: string
  payload: unknown
}

type Reply =
  | { ok: true; value: unknown }
  | { ok: false; error: string; code: ErrorCode }

export class RequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message)
  }
}

/** A map from request type to its payload and result, implemented by the background. */
/** The wire payload and reply of one operation. Acknowledgements return null. */
export type ApiCall<Payload extends object | null = null, Result = null> = {
  payload: Payload
  result: Result
}
type ApiShape = Record<string, ApiCall<object | null, unknown>>

export type Sender = Browser.runtime.MessageSender & {
  kind: SenderKind
  panelWindowId?: number
  activityId?: number
  /** Request-local debug feedback only. This never changes the reply sent to the page. */
  menuDismissed?: boolean
}

/**
 * A payload as a handler receives it. A sender can put anything in a message, whatever the API
 * says, so every field is unknown until the handler checks it.
 */
type Untrusted<Payload> = { readonly [Key in keyof Payload]?: unknown }

export type Handlers<Api extends ApiShape> = {
  [K in keyof Api]: {
    allow: readonly SenderKind[]
    handle: (
      payload: Untrusted<Api[K]["payload"]>,
      sender: Sender,
    ) => Promise<Api[K]["result"]> | Api[K]["result"]
  }
}

export function senderKind(
  sender: Browser.runtime.MessageSender,
): SenderKind | null {
  if (sender.id !== browser.runtime.id || !sender.url) return null
  let url: URL
  try {
    url = new URL(sender.url)
  } catch {
    return null
  }
  if (url.origin === new URL(browser.runtime.getURL("/")).origin)
    return PAGE_KINDS[url.pathname] ?? null
  if (
    sender.tab?.id !== undefined &&
    sender.frameId !== undefined &&
    /^https?:$/.test(url.protocol)
  ) {
    return "contentScript"
  }
  return null
}

/** Each accepted connection owns exactly one cleanup callback. */
export type PortHandlers = Record<
  string,
  {
    allow: SenderKind
    connect: (port: Browser.runtime.Port) => () => void
  }
>

/** Runs after sender authorization. The handler remains responsible for validating fields. */
export type RequestMiddleware = (
  request: { type: string; sender: Sender; fields: Record<string, unknown> },
  next: () => unknown,
) => unknown

/** Routes only Keyward requests. Offscreen documents and content scripts have their own channels. */
export class RequestRouter<Api extends ApiShape> {
  constructor(
    private readonly handlers: Handlers<Api>,
    private readonly errorCode: (error: unknown) => ErrorCode,
    private readonly middleware?: RequestMiddleware,
  ) {}

  listen(ports: PortHandlers = {}): () => void {
    const onConnect = (port: Browser.runtime.Port) => {
      const route = Object.hasOwn(ports, port.name)
        ? ports[port.name]
        : undefined
      if (!route) return
      if (!port.sender || senderKind(port.sender) !== route.allow) {
        port.disconnect()
        return
      }
      port.onDisconnect.addListener(route.connect(port))
    }
    const hasPorts = Object.keys(ports).length > 0
    browser.runtime.onMessage.addListener(this.receive)
    if (hasPorts) browser.runtime.onConnect.addListener(onConnect)
    return () => {
      browser.runtime.onMessage.removeListener(this.receive)
      if (hasPorts) browser.runtime.onConnect.removeListener(onConnect)
    }
  }

  private readonly receive = (
    message: unknown,
    sender: Browser.runtime.MessageSender,
    respond: (reply: Reply) => void,
  ): boolean => {
    if (
      !isRecord(message) ||
      message.keyward !== 1 ||
      typeof message.type !== "string"
    )
      return false

    // A newer view can ask an older worker for an operation it does not implement.
    const { type, payload } = message
    const handler = Object.hasOwn(this.handlers, type)
      ? this.handlers[type]
      : undefined
    if (!handler) {
      respond({ ok: false, error: "Unsupported request", code: "unsupported" })
      return false
    }
    const kind = senderKind(sender)
    if (!kind || !handler.allow.includes(kind)) {
      respond({ ok: false, error: "Not allowed", code: "forbidden" })
      return false
    }

    const context: Sender = { ...sender, kind }
    if (
      kind === "popup" &&
      sender.url &&
      new URL(sender.url).pathname === SIDE_PANEL_PATH
    ) {
      const id = message.panelWindowId
      if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
        respond({ ok: false, error: "Missing panel window", code: "forbidden" })
        return false
      }
      context.panelWindowId = id
    }
    const fields = isRecord(payload) ? payload : {}
    const invoke = () => handler.handle(fields, context)
    // Invoke in the message listener's call stack, while Chrome still grants user activation.
    const dispatch = async () =>
      this.middleware
        ? this.middleware({ type, sender: context, fields }, invoke)
        : invoke()
    // Chrome keeps this particular response channel open only when the listener returns true.
    dispatch().then(
      (value) => respond({ ok: true, value: value ?? null }),
      (error: unknown) =>
        respond({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          code: this.errorCode(error),
        }),
    )
    return true
  }
}

/** Bind an API once, so every call infers its payload and result from the operation name. */
export function createRequestClient<Api extends ApiShape>(
  panelWindowId?: Promise<number | undefined>,
) {
  return async function request<K extends keyof Api & string>(
    type: K,
    payload: Api[K]["payload"],
  ): Promise<Api[K]["result"]> {
    const envelope: Envelope = { keyward: 1, type, payload }
    let reply: unknown
    try {
      if (panelWindowId !== undefined)
        envelope.panelWindowId = await panelWindowId
      reply = await browser.runtime.sendMessage(envelope)
    } catch (error) {
      // A stopped worker may have completed the operation. Do not retry it automatically.
      const reason = error instanceof Error ? error.message : String(error)
      throw new RequestError(reason, "interrupted")
    }
    if (reply === undefined || reply === null)
      throw new RequestError("No response from the background", "noResponse")
    if (isRecord(reply)) {
      if (reply.ok === true && Object.hasOwn(reply, "value")) return reply.value
      // Preserve error codes introduced by a newer worker.
      if (
        reply.ok === false &&
        typeof reply.error === "string" &&
        typeof reply.code === "string"
      )
        throw new RequestError(reply.error, reply.code)
    }
    throw new RequestError("Invalid response from the background", "internal")
  }
}
