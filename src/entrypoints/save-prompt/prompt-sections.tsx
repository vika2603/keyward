import { KeyRoundIcon, XIcon } from "lucide-react"
import { useId } from "react"
import type { PromptState } from "@/background/api"
import { AnnounceOnce } from "@/components/keyward/announcer"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { FormField } from "@/components/keyward/form-field"
import { InlineButton } from "@/components/keyward/inline-button"
import { SecretInput } from "@/components/keyward/secret-input"
import { SiteIcon } from "@/components/keyward/site-icon"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import type { SelectRoomProps } from "./use-frame-room"

const NO_FOLDER = "none"

function promptTitle(mode: PromptState["mode"]): string {
  if (mode === "update") return t("overlay.prompt.updateTitle")
  if (mode === "locked") return t("overlay.prompt.lockedTitle")
  return t("overlay.prompt.saveTitle")
}

/**
 * The prompt's question, which names its dialog and is announced as the prompt shows, and its close
 * button.
 */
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
      <AnnounceOnce text={promptTitle(mode)} />
      <h1 id={id} className="flex-1 text-sm font-medium">
        {promptTitle(mode)}
      </h1>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        // In line with the icons inside the fields below.
        className="mr-0.5"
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
    <div className="flex items-center gap-2">
      <SiteIcon host={host} text={host} flush className="size-6 text-xs" />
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
      <FormField
        size="sm"
        label={t("overlay.prompt.username")}
        htmlFor={usernameId}
      >
        <Input
          id={usernameId}
          value={username}
          onChange={(event) => onUsernameChange(event.target.value)}
          autoComplete="off"
        />
      </FormField>
      <FormField
        size="sm"
        label={t("overlay.prompt.password")}
        htmlFor={passwordId}
      >
        <SecretInput
          id={passwordId}
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
        />
      </FormField>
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
          className="flex cursor-pointer items-center gap-2.5 border-t px-2.5 py-2 text-sm first:border-t-0 hover:bg-muted/50 has-data-checked:bg-accent"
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
    <FormField size="sm" label={t("overlay.prompt.updateIn")}>
      <VaultChecklist
        vaults={vaults}
        checkedIds={checkedIds}
        disabled={disabled}
        onToggle={onToggle}
      />
    </FormField>
  )
}

/** The locked vault to save to and what unlocks it: a Bitwarden vault's master password or passkey. */
export function LockedVaultUnlock({
  vaults,
  target,
  onTargetChange,
  selectProps,
  asksMasterPassword,
  masterPassword,
  masterPasswordRefused,
  onMasterPasswordChange,
  canUsePasskey,
  disabled,
  onPasskeyUnlock,
}: {
  vaults: VaultInfo[]
  target: string | null
  onTargetChange: (vaultId: string) => void
  selectProps: SelectRoomProps
  asksMasterPassword: boolean
  masterPassword: string
  /** The vault refused this master password; the field shows it as invalid. */
  masterPasswordRefused: boolean
  onMasterPasswordChange: (value: string) => void
  canUsePasskey: boolean
  disabled: boolean
  onPasskeyUnlock: () => void
}) {
  const masterId = useId()
  return (
    <div className="flex flex-col gap-3">
      {vaults.length > 0 && (
        <FormField size="sm" label={t("overlay.prompt.saveTo")}>
          <VaultSelect
            vaults={vaults}
            value={target}
            onChange={onTargetChange}
            label={t("overlay.prompt.saveTo")}
            alignItemWithTrigger={false}
            {...selectProps}
          />
        </FormField>
      )}
      {asksMasterPassword && (
        <FormField
          size="sm"
          label={t("overlay.prompt.masterPassword")}
          htmlFor={masterId}
        >
          <SecretInput
            id={masterId}
            value={masterPassword}
            // Read-only rather than disabled: a disabled field drops the focus of a user who submitted from it.
            readOnly={disabled}
            aria-invalid={masterPasswordRefused || undefined}
            onChange={(event) => onMasterPasswordChange(event.target.value)}
          />
        </FormField>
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
  selectProps,
}: {
  vaults: VaultInfo[]
  multiSave: boolean
  checkedIds: readonly string[]
  target: string | null
  disabled: boolean
  onToggle: (vaultId: string) => void
  onTargetChange: (vaultId: string) => void
  selectProps: SelectRoomProps
}) {
  return (
    <FormField size="sm" label={t("overlay.prompt.saveTo")}>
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
          {...selectProps}
        />
      )}
    </FormField>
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
    <FormField size="sm" label={t("overlay.prompt.name")} htmlFor={nameId}>
      <Input
        id={nameId}
        value={value}
        placeholder={host}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
      />
    </FormField>
  )
}

/** The folder of the Bitwarden vault the new login goes in; null for none. */
export function FolderField({
  folders,
  folderId,
  onChange,
  selectProps,
}: {
  folders: readonly Folder[]
  folderId: string | null
  onChange: (folderId: string | null) => void
  selectProps: SelectRoomProps
}) {
  const folderChoices = [
    { value: NO_FOLDER, label: t("overlay.prompt.noFolder") },
    ...nestedFolderChoices(folders).map((folder) => ({
      value: folder.id,
      label: folder.label,
    })),
  ]
  return (
    <FormField size="sm" label={t("overlay.prompt.folder")}>
      <Select
        value={folderId ?? NO_FOLDER}
        {...selectProps}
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
                <span className="truncate">{choice.label}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </FormField>
  )
}

/** "Never for this site" and the button that saves, updates or unlocks. */
export function PromptActions({
  submitLabel,
  readyToSubmit,
  busy,
  waitingFor,
  onNever,
}: {
  submitLabel: string
  /** Whether the prompt holds all it needs to submit, whether or not a submit is running. */
  readyToSubmit: boolean
  busy: boolean
  /** What the user has to do for the running submit; it takes the place of "Never". */
  waitingFor: string | null
  onNever: () => void
}) {
  return (
    <div className="flex items-center gap-3">
      {waitingFor ? (
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {waitingFor}
        </p>
      ) : (
        <InlineButton
          className="text-xs text-muted-foreground hover:text-foreground"
          disabled={busy}
          onClick={onNever}
        >
          {t("overlay.prompt.never")}
        </InlineButton>
      )}
      <BusyButton
        type="submit"
        className="ml-auto"
        busy={busy}
        disabled={!readyToSubmit}
      >
        {submitLabel}
      </BusyButton>
    </div>
  )
}
