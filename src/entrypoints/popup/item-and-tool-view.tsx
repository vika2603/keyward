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
function EditNoteView(props: {
  vault: VaultInfo
  note: NoteSummary
  onBack: () => void
  onDone: () => void
}) {
  /** Leaves without saving: the change is dropped, so the form opens on the saved note again. */
  const leave = async () => {
    await saveNoteDraft(itemDraftKey(props.vault.id, props.note.id), null)
    props.onBack()
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={
          props.note.recordKind
            ? t(`popup.record.${props.note.recordKind}`)
            : t("popup.note.editTitle")
        }
        onBack={() => void leave()}
      />
      <NoteForm
        target={{ mode: "edit", vault: props.vault, note: props.note }}
        onDone={props.onDone}
        onCancel={props.onBack}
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
  /** Items may have changed, so the list must not show again as it was. */
  onChanged: () => void
  onNavigate: (view: View) => void
  onOpenPasswords: (site?: string) => Promise<void>
}

export function ItemAndToolView(props: ItemAndToolProps) {
  const { view, back, onNavigate } = props
  const done = () => {
    props.onChanged()
    back()
  }
  const moved = () => {
    props.onChanged()
    onNavigate({ name: "main" })
  }
  const editor = { onBack: back, onDone: done }
  const transfer = { onBack: done, onMoved: moved }
  const openPasswords =
    "login" in view && view.vault.kind === "apple"
      ? () => props.onOpenPasswords(view.login.host)
      : undefined
  switch (view.name) {
    case "add":
      return <AddView {...view} {...editor} />
    case "detail": {
      const go =
        (name: "edit" | "transfer" | "passwordHistory" | "editCredentials") =>
        () =>
          onNavigate({ ...view, name })
      return (
        <DetailView
          {...view}
          {...editor}
          onEdit={go("edit")}
          onTransfer={go("transfer")}
          onPasswordHistory={go("passwordHistory")}
          onEditCredentials={go("editCredentials")}
          onOpenPasswords={openPasswords}
        />
      )
    }
    case "note": {
      const { vault, note } = view
      return (
        <NoteView
          {...view}
          {...editor}
          onEdit={() => onNavigate({ name: "editNote", vault, note })}
          onTransfer={() => onNavigate({ name: "transferNote", vault, note })}
        />
      )
    }
    case "editNote":
      return <EditNoteView {...view} {...editor} />
    case "transferNote":
      return <TransferNoteView {...view} {...transfer} />
    case "passwordHistory":
      return <PasswordHistoryView {...view} onBack={back} />
    case "edit":
      return <EditView {...view} {...editor} />
    case "editCredentials":
      return (
        <CredentialsEditView
          {...view}
          onDone={(login) => {
            props.onChanged()
            onNavigate({ ...view, name: "detail", login })
          }}
          onCancel={back}
          onOpenPasswords={openPasswords}
        />
      )
    case "transfer":
      return <TransferView {...view} {...transfer} />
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
          onBack={done}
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
