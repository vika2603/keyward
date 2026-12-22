import type { PopupView } from "@/background/api"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
  VaultInfo,
} from "@/lib/providers/types"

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
      note: { id: item.id, name: item.name },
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
