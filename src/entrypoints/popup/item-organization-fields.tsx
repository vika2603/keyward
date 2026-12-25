import { FolderPlusIcon } from "lucide-react"
import { useId, useState } from "react"
import { FormField } from "@/components/keyward/form-field"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { t } from "@/lib/i18n"
import type { Folder, VaultGroups } from "@/lib/providers/types"
import { FolderForm } from "./folder-form"
import { FolderPicker } from "./folder-picker"

const PERSONAL_OWNER = "personal"

/** Folder picker using Bitwarden's slash-delimited nested tree formatting. */
export function FolderSelectField({
  vaultId,
  onCreated,
  folders,
  value,
  onChange,
}: {
  vaultId: string
  onCreated: () => void
  folders: readonly Folder[]
  value: string | null
  onChange: (folderId: string | null) => void
}) {
  const [creating, setCreating] = useState(false)
  const title = t("popup.folders.create")
  return (
    <FormField label={t("popup.add.folder")}>
      <div className="flex items-center gap-2">
        <FolderPicker
          folders={folders}
          value={value}
          onChange={onChange}
          label={t("popup.add.folder")}
          empty={t("popup.main.filter.noFolder")}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          title={title}
          aria-label={title}
          onClick={() => setCreating(true)}
        >
          <FolderPlusIcon />
        </Button>
      </div>
      {creating && (
        <FolderForm
          vaultId={vaultId}
          folders={folders}
          close={() => setCreating(false)}
          onSaved={(folder) => {
            onCreated()
            onChange(folder.id)
          }}
        />
      )}
    </FormField>
  )
}

/** Owner (personal vs organization) and collection checkboxes for creating Bitwarden items. */
export function OwnerAndCollectionsField({
  groups,
  organizationId,
  collectionIds,
  onChange,
}: {
  groups: VaultGroups
  organizationId: string | null
  collectionIds: string[]
  onChange: (next: {
    organizationId: string | null
    collectionIds: string[]
  }) => void
}) {
  if (!groups.organizations.length) return null
  const ownerChoices = [
    { value: PERSONAL_OWNER, label: t("popup.main.filter.myVault") },
    ...groups.organizations.map((organization) => ({
      value: organization.id,
      label: organization.name,
    })),
  ]
  const orgCollections = organizationId
    ? groups.collections.filter(
        (collection) => collection.organizationId === organizationId,
      )
    : []

  const toggleCollection = (id: string, checked: boolean) => {
    const next = checked
      ? [...new Set([...collectionIds, id])]
      : collectionIds.filter((existing) => existing !== id)
    onChange({ organizationId, collectionIds: next })
  }

  return (
    <>
      <FormField label={t("popup.add.owner")}>
        <Select
          value={organizationId ?? PERSONAL_OWNER}
          onValueChange={(next) => {
            const nextOrganization = next === PERSONAL_OWNER ? null : next
            const choices = groups.collections.filter(
              (collection) => collection.organizationId === nextOrganization,
            )
            // A shared item should never go to an arbitrary first collection.
            const only = choices.length === 1 ? choices[0] : undefined
            onChange({
              organizationId: nextOrganization,
              collectionIds: only ? [only.id] : [],
            })
          }}
          items={ownerChoices}
        >
          <SelectTrigger className="w-full" aria-label={t("popup.add.owner")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {ownerChoices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </FormField>
      {organizationId && (
        <FormField label={t("popup.add.collections")}>
          <div className="flex flex-col gap-1">
            {orgCollections.map((collection) => {
              const checked = collectionIds.includes(collection.id)
              return (
                <label
                  key={collection.id}
                  className="flex min-h-7 cursor-pointer items-center gap-2 text-sm"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(value) =>
                      toggleCollection(collection.id, value === true)
                    }
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {collection.name}
                  </span>
                </label>
              )
            })}
            {!collectionIds.length && (
              <p className="text-xs text-muted-foreground">
                {t("popup.add.needCollection")}
              </p>
            )}
          </div>
        </FormField>
      )}
    </>
  )
}

/** Master password re-prompt toggle for Bitwarden login and secure note forms. */
export function RepromptSwitchField({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-3 border-t pt-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {t("popup.edit.reprompt")}
        </label>
        <p className="text-xs text-muted-foreground">
          {t("popup.edit.repromptHint")}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
    </div>
  )
}
