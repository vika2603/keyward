import { sendRequest } from "@/lib/messaging"
import type { AccountApi } from "./api/accounts"
import type { ContentApi, ContentMessage } from "./api/content"
import type { GeneratorApi } from "./api/generator"
import type { ItemApi } from "./api/items"
import type { OverlayApi } from "./api/overlays"
import type { PopupApi } from "./api/popup"

export type {
  CrossVaultConflict,
  CrossVaultConflictEntry,
} from "@/lib/providers/audit"
export type {
  ContentConfig,
  ContentMessage,
  FieldInfo,
  FieldKind,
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
export type { EncryptedBackupResult } from "./vault-backup-export"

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
export function callBackground<K extends keyof BackgroundApi & string>(
  type: K,
  payload: BackgroundApi[K]["payload"],
): Promise<BackgroundApi[K]["result"]> {
  return sendRequest<BackgroundApi, K>(type, payload)
}

export const CONTENT_MESSAGE = "keywardContent"

/**
 * A storage.local key whose value changes when vaults become ready or locked or their items
 * change. Extension views observe this timestamp, while page scripts get a config.changed notice.
 */
export const VAULTS_CHANGED_KEY = "sources.changedAt"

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

export function isContentMessage(
  message: unknown,
): message is { [CONTENT_MESSAGE]: 1 } & ContentMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    CONTENT_MESSAGE in message &&
    message[CONTENT_MESSAGE] === 1
  )
}
