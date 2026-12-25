import { useEffect, useEffectEvent, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { FormField } from "@/components/keyward/form-field"
import { HeldContent } from "@/components/keyward/held-content"
import { notify, notifyError } from "@/components/keyward/notify"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type {
  EditableNote,
  NoteSummary,
  VaultGroups,
  VaultInfo,
} from "@/lib/providers/types"
import type { RecordKind } from "@/lib/vault-record"
import { CustomFieldsEditor } from "./custom-fields-editor"
import {
  FolderSelectField,
  OwnerAndCollectionsField,
  RepromptSwitchField,
} from "./item-organization-fields"
import { RecordFields } from "./record-fields"
import { useDraftLock } from "./use-draft-lock"
import {
  itemDraftKey,
  loadNoteDraft,
  loadViewCache,
  saveNoteDraft,
} from "./view-cache"

const EMPTY_NOTE: EditableNote = { name: "", text: "", customFields: [] }

/** A note the form edits, in the vault that holds it. */
interface EditedNote {
  vault: VaultInfo
  note: NoteSummary
}

/** What the form works on: an existing note, or a new one saved to one of `targets`. */
type NoteFormTarget =
  | { mode: "edit"; vault: VaultInfo; note: NoteSummary }
  | {
      mode: "create"
      recordKind?: RecordKind
      targets: VaultInfo[]
      vaultId?: string
      folderId?: string
    }

/**
 * The note in the form, and the change that also keeps it as a draft: the draft kept for the note,
 * else the note as loaded when editing, else an empty note. `onUnloaded` hears why a note to edit
 * could not be loaded.
 */
function useNoteDraft(
  editing: EditedNote | null,
  vaultId: string | null,
  creating: Extract<NoteFormTarget, { mode: "create" }> | null,
  restoreDestination: (id: string) => boolean,
  onUnloaded: (error: unknown) => void,
) {
  const initialVault = creating?.vaultId
  const recordKind = creating?.recordKind ?? editing?.note.recordKind
  const [form, setForm] = useState<EditableNote | null>(() => {
    if (editing) return null
    const empty: EditableNote = recordKind
      ? { ...EMPTY_NOTE, record: { kind: recordKind, values: {} } }
      : EMPTY_NOTE
    if (creating?.folderId && initialVault === vaultId)
      return { ...empty, folderId: creating.folderId }
    return empty
  })
  const editedVaultId = editing?.vault.id
  const editedNoteId = editing?.note.id
  const draftKey =
    editedVaultId && editedNoteId
      ? itemDraftKey(editedVaultId, editedNoteId)
      : "new"
  const touched = useRef(false)
  const restore = useEffectEvent(restoreDestination)
  const leaveUnloaded = useEffectEvent(onUnloaded)
  useEffect(() => {
    let active = true
    if (!editedVaultId || !editedNoteId) {
      if (recordKind) return
      void loadViewCache().then((cache) => {
        const draft = cache?.noteDrafts?.new
        if (!active || touched.current || !draft) return
        if (
          initialVault &&
          (cache.newNoteInitialVault ?? cache.newNoteVaultId) !== initialVault
        )
          return
        if (cache.newNoteVaultId && !restore(cache.newNoteVaultId)) return
        setForm(draft)
      })
      return () => {
        active = false
      }
    }
    Promise.all([
      callBackground("popup.editableNote", {
        vaultId: editedVaultId,
        noteId: editedNoteId,
      }),
      recordKind ? null : loadNoteDraft(draftKey),
    ]).then(
      ([loaded, draft]) =>
        active && setForm(loaded.record ? loaded : (draft ?? loaded)),
      (error) => active && leaveUnloaded(error),
    )
    return () => {
      active = false
    }
  }, [editedVaultId, editedNoteId, draftKey, initialVault, recordKind])

  const update = (change: Partial<EditableNote>, destination = vaultId) => {
    if (!form) return
    touched.current = true
    const next = { ...form, ...change }
    setForm(next)
    if (next.record) return
    // Changing the account alone must not redirect the next new note.
    const hasContent =
      editing || next.name || next.text || next.customFields.length
    void saveNoteDraft(
      draftKey,
      hasContent ? next : null,
      destination,
      initialVault,
    )
  }
  return { form, update, draftKey }
}

/** The note's folder, and for a new note its owner and collections. */
function NoteGroupFields({
  vaultId,
  onCreated,
  groups,
  form,
  withOwner,
  onChange,
}: {
  vaultId: string
  onCreated: () => void
  groups: VaultGroups
  form: EditableNote
  withOwner: boolean
  onChange: (change: Partial<EditableNote>) => void
}) {
  return (
    <>
      <FolderSelectField
        vaultId={vaultId}
        onCreated={onCreated}
        folders={groups.folders}
        value={form.folderId ?? null}
        onChange={(folderId) => onChange({ folderId })}
      />
      {withOwner && (
        <OwnerAndCollectionsField
          groups={groups}
          organizationId={form.organizationId ?? null}
          collectionIds={form.collectionIds ?? []}
          onChange={({ organizationId, collectionIds }) =>
            onChange({ organizationId, collectionIds })
          }
        />
      )}
    </>
  )
}

/**
 * A secure note's name, text and custom fields, with the button that saves them. A note to edit
 * that cannot be loaded leaves the form through `onCancel`, or `onDone` without it.
 */
export function NoteForm({
  target,
  onDone,
  onCancel,
}: {
  target: NoteFormTarget
  onDone: () => void
  /** Shown as a second button when given. */
  onCancel?: () => void
}) {
  const editing = target.mode === "edit" ? target : null
  const [vaultId, setVaultId] = useState<string | null>(
    target.mode === "create"
      ? (target.targets.find((vault) => vault.id === target.vaultId)?.id ??
          target.targets[0]?.id ??
          null)
      : null,
  )
  // Without the note there is nothing to edit; its draft stays for the next try.
  const { form, update, draftKey } = useNoteDraft(
    editing,
    vaultId,
    target.mode === "create" ? target : null,
    (id) => {
      if (
        target.mode !== "create" ||
        !target.targets.some((vault) => vault.id === id)
      )
        return false
      setVaultId(id)
      return true
    },
    (error) => {
      notifyError(error)
      const leave = onCancel ?? onDone
      leave()
    },
  )
  const { busy, run } = useAction()
  const [saveAttempt] = useState(() => crypto.randomUUID())

  const save = async () => {
    if (!form || !canSave) return
    await run(async () => {
      if (editing) {
        await callBackground("popup.editNote", {
          vaultId: editing.vault.id,
          noteId: editing.note.id,
          note: form,
        })
        notify(t("popup.add.saved", { name: form.name.trim() }), "success")
      } else if (vaultId) {
        await callBackground("popup.saveNote", {
          vaultId,
          note: form,
          attempt: saveAttempt,
        })
        notify(t("popup.add.saved", { name: form.name.trim() }), "success")
      }
      if (!form?.record) await saveNoteDraft(draftKey, null)
      onDone()
    })
  }

  /** Leaves without saving: the change is dropped, so the form opens on the saved note again. */
  const cancel = async () => {
    if (!form?.record) await saveNoteDraft(draftKey, null)
    onCancel?.()
  }

  const activeVaultId = editing ? editing.vault.id : vaultId
  useDraftLock(activeVaultId, onDone)
  const {
    data: groups,
    error: groupsError,
    reload,
  } = useBackgroundQuery(
    "popup.groups",
    { vaultId: activeVaultId ?? "" },
    { enabled: Boolean(activeVaultId) },
  )
  const groupsKnown = !activeVaultId || groups !== null || groupsError !== null

  const needsCollection =
    !editing &&
    Boolean(form?.organizationId) &&
    (form?.collectionIds?.length ?? 0) === 0
  const canSave =
    Boolean(form?.name.trim()) &&
    (form?.record?.kind !== "sshKey" ||
      Boolean(form.record.values.privateKey?.trim())) &&
    !needsCollection &&
    Boolean(editing || vaultId)

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        {!form && (
          <div role="status" className="flex flex-col gap-4 py-1">
            <span className="sr-only">{t("common.loading")}</span>
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}
        {form && (
          <div className="flex flex-col gap-3">
            <FormField label={t("popup.edit.name")} htmlFor="note-name">
              <Input
                id="note-name"
                value={form.name}
                onChange={(event) => update({ name: event.target.value })}
                autoComplete="off"
                autoFocus={target.mode === "create"}
                required
              />
            </FormField>
            {form.record && (
              <RecordFields
                record={form.record}
                onChange={(record) => update({ record })}
              />
            )}
            <FormField
              label={
                form.record ? t("popup.detail.notes") : t("popup.note.content")
              }
              htmlFor="note-text"
            >
              <Textarea
                id="note-text"
                rows={3}
                className="min-h-19 max-h-56 field-sizing-content"
                value={form.text}
                onChange={(event) => update({ text: event.target.value })}
              />
            </FormField>
            <FormField label={t("popup.detail.customFields")}>
              <CustomFieldsEditor
                fields={form.customFields}
                onChange={(customFields) => update({ customFields })}
              />
            </FormField>
            {target.mode === "create" && (
              <FormField label={t("popup.add.saveTo")}>
                <VaultSelect
                  vaults={target.targets}
                  value={vaultId}
                  onChange={(nextVaultId) => {
                    setVaultId(nextVaultId)
                    update(
                      {
                        folderId: null,
                        organizationId: null,
                        collectionIds: [],
                      },
                      nextVaultId,
                    )
                  }}
                  label={t("popup.add.saveTo")}
                />
              </FormField>
            )}
            {/* Drawn together, as the folders would push the switch down. */}
            <HeldContent ready={groupsKnown}>
              {groups && activeVaultId && (
                <NoteGroupFields
                  vaultId={activeVaultId}
                  onCreated={reload}
                  groups={groups}
                  form={form}
                  withOwner={target.mode === "create"}
                  onChange={update}
                />
              )}
              <RepromptSwitchField
                checked={form.reprompt === true}
                onChange={(reprompt) => update({ reprompt })}
              />
            </HeldContent>
          </div>
        )}
      </div>
      <Separator />
      <div className="flex gap-2 px-4 pt-2.5 pb-3">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={() => void cancel()}
          >
            {t("popup.edit.cancel")}
          </Button>
        )}
        <BusyButton
          type="submit"
          className="flex-1"
          busy={busy}
          disabled={!canSave}
        >
          {t("popup.add.save")}
        </BusyButton>
      </div>
    </form>
  )
}
