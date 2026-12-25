import type { PopupView } from "@/background/api"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
  VaultInfo,
} from "@/lib/providers/types"
import type { RecordKind } from "@/lib/vault-record"

/** Present when the opened item lives in the trash rather than the active vault. */
export interface TrashInfo {
  editable: boolean
  deletedAt?: number
}

/** Present when the opened item lives in the archive rather than the active vault. */
export interface ArchiveInfo {
  editable: boolean
  archivedAt?: number
}

/** Restore the report after inspecting a login, without caching audit results. */
export type CheckupFilter =
  | "all"
  | "weak"
  | "reused"
  | "insecureHttp"
  | "conflicts"
export type CheckupPosition = {
  filter: CheckupFilter
  scrollTop: number
  focusKey: string
}

type LoginRoute = {
  vault: VaultInfo
  login: LoginSummary
  fromRecent?: boolean
  fromCheckup?: CheckupPosition
}

export type View =
  | PopupView
  | {
      name: "add"
      vaultId?: string
      folderId?: string
      startWithNote?: boolean
      startRecord?: RecordKind
    }
  | { name: "history" }
  | { name: "recent" }
  | { name: "security"; position?: CheckupPosition }
  | (LoginRoute & {
      name: "detail" | "passwordHistory"
      trashed?: TrashInfo
      archived?: ArchiveInfo
    })
  | (LoginRoute & { name: "edit" | "editCredentials" | "transfer" })
  | {
      name: "note"
      vault: VaultInfo
      note: NoteSummary
      trashed?: TrashInfo
      archived?: ArchiveInfo
    }
  | { name: "editNote"; vault: VaultInfo; note: NoteSummary }
  | { name: "transferNote"; vault: VaultInfo; note: NoteSummary }

interface ViewRule {
  /**
   * Whether the view cannot move to a window of its own: its typed input is not handed over,
   * closing the popup ends a pairing in progress, and it leaves a site asking for a login to the
   * browser.
   */
  staysInPopup: boolean
  /** Whether a popup opened again soon after returns to the view, which writes it to storage.session. */
  restorable: boolean
}

/** Every view decides both, so that a new one does not compile until it has. */
export const VIEW_RULES: Readonly<Record<View["name"], ViewRule>> = {
  main: { staysInPopup: false, restorable: true },
  detail: { staysInPopup: false, restorable: true },
  note: { staysInPopup: false, restorable: true },
  generator: { staysInPopup: false, restorable: true },
  history: { staysInPopup: false, restorable: true },
  passwordHistory: { staysInPopup: false, restorable: true },
  security: { staysInPopup: false, restorable: true },
  recent: { staysInPopup: false, restorable: false },
  add: { staysInPopup: true, restorable: true },
  edit: { staysInPopup: true, restorable: true },
  editNote: { staysInPopup: true, restorable: true },
  editCredentials: { staysInPopup: true, restorable: false },
  transfer: { staysInPopup: true, restorable: false },
  transferNote: { staysInPopup: true, restorable: false },
  connect: { staysInPopup: true, restorable: false },
  codeSetup: { staysInPopup: true, restorable: false },
  httpAuth: { staysInPopup: true, restorable: false },
  passkey: { staysInPopup: true, restorable: false },
}

/** The view, or the main view for one this popup does not know, as a background of another version may ask for. */
export function knownView(view: View): View {
  return Object.hasOwn(VIEW_RULES, view.name) ? view : { name: "main" }
}

/**
 * A list row carries a VaultView, which also contains every other item. Keep only account
 * metadata when leaving the list, including when restoring a view saved by an older popup.
 */
export function compactView(view: View): View {
  if (!("vault" in view) || !("logins" in view.vault)) return view
  const { vault } = view
  return {
    ...view,
    vault: {
      id: vault.id,
      kind: vault.kind,
      label: vault.label,
      labelLines: vault.labelLines,
      status: vault.status,
      error: vault.error,
      awaitingUser: vault.awaitingUser,
      needsSetup: vault.needsSetup,
      confirmsWithSystem: vault.confirmsWithSystem,
      keepsFolders: vault.keepsFolders,
    },
  }
}

/** The note or login view of an item opened from the trash or the archive. */
export function storedItemView(
  vault: VaultInfo,
  item: TrashedItem | ArchivedItem,
  state: { trashed: TrashInfo } | { archived: ArchiveInfo },
): View {
  if (item.kind === "note")
    return {
      name: "note",
      vault,
      note: { id: item.id, name: item.name, recordKind: item.recordKind },
      ...state,
    }
  return {
    name: "detail",
    vault,
    login: {
      id: item.id,
      username: item.username ?? "",
      title: item.name,
      host: item.host,
    },
    ...state,
  }
}
