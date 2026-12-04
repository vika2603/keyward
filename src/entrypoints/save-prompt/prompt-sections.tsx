import { KeyRoundIcon, XIcon } from "lucide-react"
import { type ReactNode, useId } from "react"
import type { PromptState } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { SecretInput } from "@/components/keyward/secret-input"
import { SiteIcon } from "@/components/keyward/site-icon"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { t } from "@/lib/i18n"
import type { Folder, VaultInfo } from "@/lib/providers/types"

const NO_FOLDER = "none"
/** The prompt's field names, smaller than the popup's so the card stays compact over the page. */
const FIELD_NAME_CLASS = "text-xs leading-none text-muted-foreground"

/**
 * A field of the prompt: its name over its control. A name with `htmlFor` labels that control;
 * without it, the name titles the group of controls below.
 */
function PromptField({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor?: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <Field aria-labelledby={htmlFor ? undefined : titleId}>
      {htmlFor ? (
        <FieldLabel htmlFor={htmlFor} className={FIELD_NAME_CLASS}>
          {label}
        </FieldLabel>
      ) : (
        <FieldTitle id={titleId} className={FIELD_NAME_CLASS}>
          {label}
        </FieldTitle>
      )}
      {children}
    </Field>
  )
}

function promptTitle(mode: PromptState["mode"]): string {
  if (mode === "update") return t("overlay.prompt.updateTitle")
  if (mode === "locked") return t("overlay.prompt.lockedTitle")
  return t("overlay.prompt.saveTitle")
}

/** The prompt's question, which names its dialog, and its close button. */
export function PromptHeading({
  id,
  mode,
  onClose,
}: {
  id: string
  mode: PromptState["mode"]
  onClose: () => void
}) {
  return (
    <div className="flex items-center gap-2">
      <h1 id={id} className="flex-1 text-sm font-medium">
        {promptTitle(mode)}
      </h1>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t("overlay.prompt.close")}
        onClick={onClose}
      >
        <XIcon />
      </Button>
    </div>
  )
}

/** The site the login is for. */
export function PromptSite({ host }: { host: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <SiteIcon host={host} text={host} />
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {host}
      </span>
    </div>
  )
}

/** The username and password the page sent, which the user may correct before saving. */
export function CredentialFields({
  username,
  onUsernameChange,
  password,
  onPasswordChange,
}: {
  username: string
  onUsernameChange: (value: string) => void
  password: string
  onPasswordChange: (value: string) => void
}) {
  const usernameId = useId()
  const passwordId = useId()
  return (
    <div className="flex flex-col gap-3">
      <PromptField label={t("overlay.prompt.username")} htmlFor={usernameId}>
        <Input
          id={usernameId}
          className="text-sm"
          value={username}
          onChange={(event) => onUsernameChange(event.target.value)}
          autoComplete="off"
        />
      </PromptField>
      <PromptField label={t("overlay.prompt.password")} htmlFor={passwordId}>
        <SecretInput
          id={passwordId}
          className="text-sm"
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
        />
      </PromptField>
    </div>
  )
}

/** Vaults to check, each with its provider's mark. */
function VaultChecklist({
  vaults,
  checkedIds,
  disabled,
  onToggle,
}: {
  vaults: readonly VaultInfo[]
  checkedIds: readonly string[]
  disabled: boolean
  onToggle: (vaultId: string) => void
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-card">
      {vaults.map((vault) => (
        <label
          key={vault.id}
          className="flex cursor-pointer items-center gap-2.5 border-t px-2.5 py-2 text-sm first:border-t-0 hover:bg-muted/50"
        >
          <Checkbox
            checked={checkedIds.includes(vault.id)}
            disabled={disabled}
            onCheckedChange={() => onToggle(vault.id)}
          />
          <BrandIcon kind={vault.kind} className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{vaultLabel(vault)}</span>
        </label>
      ))}
    </div>
  )
}

/** Where an update goes: the one vault holding the login, or a choice among several. */
export function UpdateVaultChoice({
  vaults,
  checkedIds,
  disabled,
  onToggle,
}: {
  vaults: readonly VaultInfo[]
  checkedIds: readonly string[]
  disabled: boolean
  onToggle: (vaultId: string) => void
}) {
  const [only] = vaults
  if (vaults.length === 1 && only)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <BrandIcon kind={only.kind} />
        <span className="min-w-0">
          {t("overlay.prompt.willUpdate", { vault: vaultLabel(only) })}
        </span>
      </p>
    )
  if (vaults.length < 2) return null
  return (
    <PromptField label={t("overlay.prompt.updateIn")}>
      <VaultChecklist
        vaults={vaults}
        checkedIds={checkedIds}
        disabled={disabled}
        onToggle={onToggle}
      />
    </PromptField>
  )
}

/** The locked vault to save to and what unlocks it: a Bitwarden vault's master password or passkey. */
export function LockedVaultUnlock({
  vaults,
  target,
  onTargetChange,
  onSelectOpenChange,
  asksMasterPassword,
  masterPassword,
  onMasterPasswordChange,
  canUsePasskey,
  disabled,
  onPasskeyUnlock,
}: {
  vaults: VaultInfo[]
  target: string | null
  onTargetChange: (vaultId: string) => void
  onSelectOpenChange: (open: boolean) => void
  asksMasterPassword: boolean
  masterPassword: string
  onMasterPasswordChange: (value: string) => void
  canUsePasskey: boolean
  disabled: boolean
  onPasskeyUnlock: () => void
}) {
  const masterId = useId()
  return (
    <div className="flex flex-col gap-3">
      {vaults.length > 0 && (
        <PromptField label={t("overlay.prompt.saveTo")}>
          <VaultSelect
            vaults={vaults}
            value={target}
            onChange={onTargetChange}
            label={t("overlay.prompt.saveTo")}
            alignItemWithTrigger={false}
            onOpenChange={onSelectOpenChange}
          />
        </PromptField>
      )}
      {asksMasterPassword && (
        <PromptField
          label={t("overlay.prompt.masterPassword")}
          htmlFor={masterId}
        >
          <SecretInput
            id={masterId}
            className="text-sm"
            value={masterPassword}
            onChange={(event) => onMasterPasswordChange(event.target.value)}
          />
        </PromptField>
      )}
      {asksMasterPassword && canUsePasskey && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={disabled}
          onClick={onPasskeyUnlock}
        >
          <KeyRoundIcon />
          {t("unlock.passkey")}
        </Button>
      )}
    </div>
  )
}

/** The vaults a new login is saved to: checked in a list when there are several, else picked. */
export function SaveTargetChoice({
  vaults,
  multiSave,
  checkedIds,
  target,
  disabled,
  onToggle,
  onTargetChange,
  onSelectOpenChange,
}: {
  vaults: VaultInfo[]
  multiSave: boolean
  checkedIds: readonly string[]
  target: string | null
  disabled: boolean
  onToggle: (vaultId: string) => void
  onTargetChange: (vaultId: string) => void
  onSelectOpenChange: (open: boolean) => void
}) {
  return (
    <PromptField label={t("overlay.prompt.saveTo")}>
      {multiSave ? (
        <VaultChecklist
          vaults={vaults}
          checkedIds={checkedIds}
          disabled={disabled}
          onToggle={onToggle}
        />
      ) : (
        <VaultSelect
          vaults={vaults}
          value={target}
          onChange={onTargetChange}
          label={t("overlay.prompt.saveTo")}
          alignItemWithTrigger={false}
          onOpenChange={onSelectOpenChange}
        />
      )}
    </PromptField>
  )
}

/** The new login's name; left empty, the login is named after its site. */
export function LoginNameField({
  host,
  value,
  onChange,
}: {
  host: string
  value: string
  onChange: (value: string) => void
}) {
  const nameId = useId()
  return (
    <PromptField label={t("overlay.prompt.name")} htmlFor={nameId}>
      <Input
        id={nameId}
        className="text-sm"
        value={value}
        placeholder={host}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
      />
    </PromptField>
  )
}

/** The folder of the Bitwarden vault the new login goes in; null for none. */
export function FolderField({
  folders,
  folderId,
  onChange,
  onOpenChange,
}: {
  folders: readonly Folder[]
  folderId: string | null
  onChange: (folderId: string | null) => void
  onOpenChange: (open: boolean) => void
}) {
  const folderChoices = [
    { value: NO_FOLDER, label: t("overlay.prompt.noFolder") },
    ...nestedFolderChoices(folders).map((folder) => ({
      value: folder.id,
      label: folder.label,
    })),
  ]
  return (
    <PromptField label={t("overlay.prompt.folder")}>
      <Select
        value={folderId ?? NO_FOLDER}
        onOpenChange={onOpenChange}
        onValueChange={(value) => onChange(value === NO_FOLDER ? null : value)}
        items={folderChoices}
      >
        <SelectTrigger
          className="w-full min-w-0"
          aria-label={t("overlay.prompt.folder")}
        >
          <SelectValue className="truncate" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {folderChoices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </PromptField>
  )
}

/** "Never for this site" and the button that saves, updates or unlocks. */
export function PromptActions({
  submitLabel,
  canSubmit,
  busy,
  onNever,
}: {
  submitLabel: string
  canSubmit: boolean
  busy: boolean
  onNever: () => void
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2 text-xs text-muted-foreground"
        disabled={busy}
        onClick={onNever}
      >
        {t("overlay.prompt.never")}
      </Button>
      <Button type="submit" className="ml-auto" disabled={!canSubmit}>
        {submitLabel}
      </Button>
    </div>
  )
}
