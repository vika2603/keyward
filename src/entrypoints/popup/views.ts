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

/** The popup's views, with what each one shows. */
export type View =
  | PopupView
  | { name: "add"; vaultId?: string }
  | { name: "history" }
  | { name: "security" }
  | {
      name: "detail"
      vault: VaultInfo
      login: LoginSummary
      trashed?: TrashInfo
      archived?: ArchiveInfo
    }
  | { name: "edit"; vault: VaultInfo; login: LoginSummary }
  | { name: "editCredentials"; vault: VaultInfo; login: LoginSummary }
  | { name: "transfer"; vault: VaultInfo; login: LoginSummary }
  | {
      name: "passwordHistory"
      vault: VaultInfo
      login: LoginSummary
      trashed?: TrashInfo
      archived?: ArchiveInfo
    }
  | {
      name: "note"
      vault: VaultInfo
      note: NoteSummary
      trashed?: TrashInfo
      archived?: ArchiveInfo
    }
  | { name: "editNote"; vault: VaultInfo; note: NoteSummary }
  | { name: "transferNote"; vault: VaultInfo; note: NoteSummary }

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
