import type { LogSettingsApi } from "@/lib/log-settings"
import { createRequestClient } from "@/lib/messaging"
import { panelWindowId } from "@/lib/side-panel"
import type { AccountApi } from "./api/accounts"
import type { ContentApi } from "./api/content"
import type { GeneratorApi } from "./api/generator"
import type { ItemApi } from "./api/items"
import type { OverlayApi } from "./api/overlays"
import type { PopupApi } from "./api/popup"

export type {
  CrossVaultConflict,
  CrossVaultConflictEntry,
} from "@/lib/providers/audit"
export {
  CONTENT_MESSAGE,
  type ContentConfig,
  type ContentHandlers,
  type ContentMessage,
  type ContentMethod,
  type ContentReply,
  type ContentResult,
  contentEnvelope,
  type FieldInfo,
  type FieldKind,
  handleContentMessage,
  isContentMessage,
} from "./api/content"
export { type HistoryEntry, historyEntryOf } from "./api/generator"
export type { PromptState } from "./api/overlays"
export type { HttpAuthView, PopupView, VaultView } from "./api/popup"
export type { BatchConflictMode, BatchTransferResult } from "./batch-transfer"
export type { SaveTarget } from "./save-targets"
export type {
  ExistingLoginChoice,
  NoteTransferTarget,
  NoteTransferTargetsResult,
  TransferLoginResult,
  TransferNoteResult,
  TransferOmittedField,
  TransferTarget,
  TransferTargetsResult,
} from "./transfer"

/** Requests the background answers; `messaging.ts` checks which senders may use each one. */
export type BackgroundApi = AccountApi &
  ContentApi &
  GeneratorApi &
  ItemApi &
  OverlayApi &
  PopupApi

/**
 * Sends a request to the background and resolves with its result, or rejects with a RequestError
 * carrying the ErrorCode. A background older than the view rejects a request it does not know with
 * `unsupported`, or `noResponse` if older still; `isUnsupportedRequest` tells both apart from a
 * failure, so a view can leave the feature out.
 */
export const callBackground = createRequestClient<
  BackgroundApi & LogSettingsApi
>(panelWindowId)

/**
 * A storage.local key whose value changes when vaults become ready or locked or their items
 * change. Extension views observe this timestamp, while page scripts get a config.changed notice.
 */
export const VAULTS_CHANGED_KEY = "sources.changedAt"

/** Notify once per local write, even when several watched keys changed together. */
export function onVaultsChanged(refresh: () => void, ...relatedKeys: string[]) {
  const keys = [VAULTS_CHANGED_KEY, ...relatedKeys]
  const changed = (changes: Record<string, unknown>, area: string) => {
    if (area === "local" && keys.some((key) => key in changes)) refresh()
  }
  browser.storage.onChanged.addListener(changed)
  return () => browser.storage.onChanged.removeListener(changed)
}

/**
 * A view that asks for the Passwords pairing code holds a port of this name open. When the last
 * one closes while the code is awaited, the pairing ends and the Mac closes its code window.
 */
export const APPLE_PAIRING_PORT = "apple-pairing"

/**
 * The popup that lists the logins of a site asking through the browser's sign-in dialog holds a
 * port of this name open; when it closes without a choice, the browser's dialog asks instead.
 */
export const HTTP_AUTH_PORT = "http-auth"

/**
 * The popup showing a modal WebAuthn passkey chooser/save prompt holds a port of this name open;
 * when it closes without a choice, the request is cancelled cleanly.
 */
export const PASSKEY_PORT = "passkey-prompt"
