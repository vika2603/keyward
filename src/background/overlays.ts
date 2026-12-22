import { storage } from "wxt/utils/storage"
import type { AliasMethod } from "@/lib/email-forwarding"
import { isRecord } from "@/lib/guards"
import type { Sender } from "@/lib/messaging"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import type { FieldRules } from "@/lib/password-rules"
import { VaultError } from "@/lib/providers/types"
import { serialQueue } from "@/lib/serial-queue"
import type { FieldKind } from "./api"

interface OverlayBase {
  tabId: number
  /** The page frame whose content script shows the overlay. */
  frameId: number
  /** Posted by the content script only to the frame it created; requests carry it as proof. */
  token: string
  /** The frame of the overlay page that took over the session, once it has loaded. */
  overlayFrameId: number | null
}

/**
 * State of the in-page overlays, one per tab and kind, kept in storage.session so it survives a
 * restart of the service worker. The overlay pages are web-accessible, so a web page can embed
 * them too; they hold no data of their own and must present the session's token, which reaches
 * only the frame the content script created. The first frame to present it claims the session.
 */
class OverlaySessions<T extends OverlayBase> {
  constructor(
    private readonly kind: string,
    private readonly isSession: (value: unknown) => value is T,
  ) {}

  private key(tabId: number): `session:${string}` {
    return `session:overlay.${this.kind}.${tabId}`
  }

  async get(tabId: number): Promise<T | null> {
    const stored: unknown = await storage.getItem(this.key(tabId))
    return this.isSession(stored) ? stored : null
  }

  async set(session: T): Promise<void> {
    await storage.setItem(this.key(session.tabId), session)
  }

  async remove(tabId: number): Promise<void> {
    await storage.removeItem(this.key(tabId))
  }

  /** All active sessions of this overlay kind across open tabs. */
  async all(): Promise<T[]> {
    const prefix = `overlay.${this.kind}.`
    const all: Record<string, unknown> = await browser.storage.session.get(null)
    const sessions: T[] = []
    for (const [key, value] of Object.entries(all)) {
      if (key.startsWith(prefix) && this.isSession(value)) sessions.push(value)
    }
    return sessions
  }

  /** The session of the overlay frame that sent a request; claims an unclaimed one. */
  async claim(sender: Sender, token: unknown): Promise<T> {
    const tabId = sender.tab?.id
    const frameId = sender.frameId
    if (tabId === undefined || frameId === undefined) throw forbidden()
    const session = await this.get(tabId)
    if (!session) throw new VaultError("Nothing to show", "overlay.closed")
    if (typeof token !== "string" || !token || token !== session.token)
      throw forbidden()
    if (session.overlayFrameId === frameId) return session
    if (session.overlayFrameId !== null) throw forbidden()
    const claimed = { ...session, overlayFrameId: frameId }
    await this.set(claimed)
    return claimed
  }
}

function forbidden(): VaultError {
  return new VaultError(
    "This overlay does not belong to the session",
    "forbidden",
  )
}

export interface MenuSession extends OverlayBase {
  kind: FieldKind
  /** Whether the field takes a new password. */
  newPassword?: boolean
  signupField?: "username" | "email"
  alias?: AliasMethod
  usernamePreview?: string
  /** What the field sets for a password, which the generated one keeps to. */
  fieldRules?: FieldRules | null
  /** The generated password the menu offers, kept so the fill uses the one shown. */
  suggestion?: string
  suggestionPage?: string
  /** Whether the page waits for a passkey sign-in, which the menu offers. */
  passkey?: boolean
  /** Serialized conditional WebAuthn get request held by the page, for Bitwarden passkey matching. */
  passkeyRequest?: PasskeyGetRequest | null
}

export interface PromptSession extends OverlayBase {
  mode: "save" | "update" | "locked"
  url: string
  username: string
  password: string
  /** Whether the submitted password came from a new-password or generated-password flow. */
  newPassword?: boolean
  /** Current password submitted alongside a new password on a change-password form. */
  currentPassword?: string
  /** For updates: the primary vault and login whose password changes. */
  update: { vaultId: string; loginId: string } | null
  /** For updates: every matching editable vault and login whose password changes. */
  updates?: { vaultId: string; loginId: string }[]
  /** For saves: vaults that saved the login before a save to another vault failed. */
  savedVaultIds?: string[]
  /** Names the session's one attempt to store its login, through every retry and every vault. */
  saveAttempt?: string
  /** Set when the user triggered unlock from a locked prompt to auto-save once ready. */
  pendingAutoSave?: {
    vaultId: string
    name: string
    folderId: string | null
  } | null
}

/** Whether a stored record has the fields every overlay session has. */
function hasOverlayBase(record: Record<string, unknown>): boolean {
  return (
    typeof record.tabId === "number" &&
    typeof record.frameId === "number" &&
    typeof record.token === "string" &&
    (record.overlayFrameId === null ||
      typeof record.overlayFrameId === "number")
  )
}

function isMenuSession(value: unknown): value is MenuSession {
  return (
    isRecord(value) &&
    hasOverlayBase(value) &&
    (value.kind === "login" || value.kind === "code")
  )
}

const PROMPT_MODES: readonly PromptSession["mode"][] = [
  "save",
  "update",
  "locked",
]

function isStoredLogin(
  value: unknown,
): value is NonNullable<PromptSession["update"]> {
  return (
    isRecord(value) &&
    typeof value.vaultId === "string" &&
    typeof value.loginId === "string"
  )
}

function isPromptSession(value: unknown): value is PromptSession {
  if (!isRecord(value) || !hasOverlayBase(value)) return false
  return (
    PROMPT_MODES.some((mode) => mode === value.mode) &&
    typeof value.url === "string" &&
    typeof value.username === "string" &&
    typeof value.password === "string" &&
    (value.update === null || isStoredLogin(value.update))
  )
}

/** Serialize only the short read/write pairs. Computing a suggestion for one
 * field must never hold up opening the next field or restore an old token. */
class MenuSessions extends OverlaySessions<MenuSession> {
  private readonly write = serialQueue()

  open(session: MenuSession) {
    return this.write(async () => {
      const previous = await this.get(session.tabId)
      await this.set(session)
      return previous
    })
  }

  override claim(sender: Sender, token: unknown) {
    return this.write(() => super.claim(sender, token))
  }

  update(
    session: MenuSession,
    patch: Pick<
      MenuSession,
      "suggestionPage" | "suggestion" | "usernamePreview" | "alias"
    >,
  ) {
    return this.write(async () => {
      const current = await this.get(session.tabId)
      if (current?.token === session.token)
        await this.set({ ...current, ...patch })
    })
  }

  dismiss(tabId: number, frameId: number, token: unknown) {
    return this.write(async () => {
      const current = await this.get(tabId)
      if (current && current.frameId === frameId && current.token === token)
        await this.remove(tabId)
    })
  }
}

export const menuSessions = new MenuSessions("menu", isMenuSession)
export const promptSessions = new OverlaySessions<PromptSession>(
  "prompt",
  isPromptSession,
)
