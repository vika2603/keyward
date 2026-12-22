import { t } from "@/lib/i18n"
import type { NoteSummary, VaultInfo } from "@/lib/providers/types"
import { AddView } from "./add-view"
import { CodeSetupView } from "./code-setup-view"
import { CredentialsEditView } from "./credentials-edit-view"
import { DetailView } from "./detail/detail-view"
import { NoteView } from "./detail/note-view"
import { PasswordHistoryView } from "./detail/password-history-view"
import { EditView } from "./edit-view"
import { GeneratorView } from "./generator/generator-view"
import { BackHeader } from "./header"
import { HistoryView } from "./history-view"
import { NoteForm } from "./note-form"
import { RecentView } from "./recent-view"
import { SecurityView } from "./security-view"
import { TransferNoteView, TransferView } from "./transfer-view"
import { itemDraftKey, saveNoteDraft } from "./view-cache"
import type { View } from "./views"

/** A secure note's form, to change it; going back returns to the note. */
function EditNoteView({
  vault,
  note,
  onBack,
}: {
  vault: VaultInfo
  note: NoteSummary
  onBack: () => void
}) {
  /** Leaves without saving: the change is dropped, so the form opens on the saved note again. */
  const leave = async () => {
    await saveNoteDraft(itemDraftKey(vault.id, note.id), null)
    onBack()
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.note.editTitle")}
        onBack={() => void leave()}
      />
      <NoteForm
        target={{ mode: "edit", vault, note }}
        onDone={onBack}
        onCancel={onBack}
      />
    </div>
  )
}

type ItemAndTool = Exclude<
  View,
  { name: "main" | "connect" | "httpAuth" | "passkey" }
>

export interface ItemAndToolProps {
  view: ItemAndTool
  back: () => void
  onNavigate: (view: View) => void
  onOpenPasswords: (site?: string) => Promise<void>
}

export function ItemAndToolView({
  view,
  back,
  onNavigate,
  onOpenPasswords,
}: ItemAndToolProps) {
  const openPasswords =
    "login" in view && view.vault.kind === "apple"
      ? () => onOpenPasswords(view.login.host)
      : undefined
  switch (view.name) {
    case "add":
      return <AddView onBack={back} {...view} />
    case "detail":
      return (
        <DetailView
          vault={view.vault}
          login={view.login}
          trashed={view.trashed}
          archived={view.archived}
          onBack={back}
          onEdit={() => onNavigate({ ...view, name: "edit" })}
          onTransfer={() =>
            onNavigate({
              ...view,
              name: "transfer",
            })
          }
          onPasswordHistory={() =>
            onNavigate({ ...view, name: "passwordHistory" })
          }
          onEditCredentials={() =>
            onNavigate({
              ...view,
              name: "editCredentials",
            })
          }
          onOpenPasswords={openPasswords}
        />
      )
    case "note":
      return (
        <NoteView
          vault={view.vault}
          note={view.note}
          trashed={view.trashed}
          archived={view.archived}
          onBack={back}
          onEdit={() =>
            onNavigate({ name: "editNote", vault: view.vault, note: view.note })
          }
          onTransfer={() =>
            onNavigate({
              name: "transferNote",
              vault: view.vault,
              note: view.note,
            })
          }
        />
      )
    case "editNote":
      return <EditNoteView vault={view.vault} note={view.note} onBack={back} />
    case "transferNote":
      return (
        <TransferNoteView
          vault={view.vault}
          note={view.note}
          onBack={back}
          onMoved={() => onNavigate({ name: "main" })}
        />
      )
    case "passwordHistory":
      return (
        <PasswordHistoryView
          vault={view.vault}
          login={view.login}
          onBack={back}
        />
      )
    case "edit":
      return <EditView vault={view.vault} login={view.login} onDone={back} />
    case "editCredentials":
      return (
        <CredentialsEditView
          vault={view.vault}
          login={view.login}
          onDone={(login) => onNavigate({ ...view, name: "detail", login })}
          onCancel={back}
          onOpenPasswords={openPasswords}
        />
      )
    case "transfer":
      return (
        <TransferView
          vault={view.vault}
          login={view.login}
          onBack={back}
          onMoved={() => onNavigate({ name: "main" })}
        />
      )
    case "generator":
      return (
        <GeneratorView
          onBack={back}
          onHistory={() => onNavigate({ name: "history" })}
        />
      )
    case "recent":
      return <RecentView onBack={back} onNavigate={onNavigate} />
    case "history":
      return <HistoryView onBack={back} />
    case "security":
      return (
        <SecurityView
          onBack={back}
          position={view.position}
          onOpenLogin={(vault, login, fromCheckup) =>
            onNavigate({ name: "detail", vault, login, fromCheckup })
          }
        />
      )
    case "codeSetup":
      return (
        <CodeSetupView
          onBack={back}
          onConnect={(vault) =>
            onNavigate({
              name: "connect",
              kind: vault.kind,
              vaultId: vault.id,
              back: "codeSetup",
            })
          }
        />
      )
    default: {
      const unknown: never = view
      return unknown
    }
  }
}
