import { KeyRoundIcon, XIcon } from "lucide-react"
import { useId } from "react"
import type { PromptState } from "@/background/api"
import { AnnounceOnce } from "@/components/keyward/announcer"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { FormField } from "@/components/keyward/form-field"
import { SecretInput } from "@/components/keyward/secret-input"
import { SiteIcon } from "@/components/keyward/site-icon"
import { VaultSelect } from "@/components/keyward/vault-select"
import {
  BusyButton,
  Button,
  InlineButton,
  ToolButton,
} from "@/components/ui/button"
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
export function PromptHeading(props: {
  id: string
  mode: PromptState["mode"]
  onClose: () => void
}) {
  return (
    <div className="flex items-center gap-2">
      <AnnounceOnce text={promptTitle(props.mode)} />
      <h1 id={props.id} className="flex-1 text-sm font-medium">
        {promptTitle(props.mode)}
      </h1>
      <ToolButton
        // In line with the icons inside the fields below.
        className="mr-0.5"
        aria-label={t("overlay.prompt.close")}
        onClick={props.onClose}
      >
        <XIcon />
      </ToolButton>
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
export function CredentialFields(props: {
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
          value={props.username}
          onChange={(event) => props.onUsernameChange(event.target.value)}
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
          value={props.password}
          onChange={(event) => props.onPasswordChange(event.target.value)}
        />
      </FormField>
    </div>
  )
}

/** Vaults to check, each with its provider's mark. */
function VaultChecklist(props: {
  vaults: readonly VaultInfo[]
  checkedIds: readonly string[]
  disabled: boolean
  onToggle: (vaultId: string) => void
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-card">
      {props.vaults.map((vault) => (
        <label
          key={vault.id}
          className="flex cursor-pointer items-center gap-2.5 border-t px-2.5 py-2 text-sm first:border-t-0 hover:bg-muted/50 has-data-checked:bg-accent"
        >
          <Checkbox
            checked={props.checkedIds.includes(vault.id)}
            disabled={props.disabled}
            onCheckedChange={() => props.onToggle(vault.id)}
          />
          <BrandIcon kind={vault.kind} className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{vaultLabel(vault)}</span>
        </label>
      ))}
    </div>
  )
}

/** Where an update goes: the one vault holding the login, or a choice among several. */
export function UpdateVaultChoice(props: {
  vaults: readonly VaultInfo[]
  checkedIds: readonly string[]
  disabled: boolean
  onToggle: (vaultId: string) => void
}) {
  const [only] = props.vaults
  if (props.vaults.length === 1 && only)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <BrandIcon kind={only.kind} />
        <span className="min-w-0">
          {t("overlay.prompt.willUpdate", { vault: vaultLabel(only) })}
        </span>
      </p>
    )
  if (props.vaults.length < 2) return null
  return (
    <FormField size="sm" label={t("overlay.prompt.updateIn")}>
      <VaultChecklist
        vaults={props.vaults}
        checkedIds={props.checkedIds}
        disabled={props.disabled}
        onToggle={props.onToggle}
      />
    </FormField>
  )
}

/** The locked vault to save to and what unlocks it: a Bitwarden vault's master password or passkey. */
export function LockedVaultUnlock(props: {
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
      {props.vaults.length > 0 && (
        <FormField size="sm" label={t("overlay.prompt.saveTo")}>
          <VaultSelect
            vaults={props.vaults}
            value={props.target}
            onChange={props.onTargetChange}
            label={t("overlay.prompt.saveTo")}
            alignItemWithTrigger={false}
            {...props.selectProps}
          />
        </FormField>
      )}
      {props.asksMasterPassword && (
        <FormField
          size="sm"
          label={t("overlay.prompt.masterPassword")}
          htmlFor={masterId}
        >
          <SecretInput
            id={masterId}
            value={props.masterPassword}
            // Read-only rather than disabled: a disabled field drops the focus of a user who submitted from it.
            readOnly={props.disabled}
            aria-invalid={props.masterPasswordRefused || undefined}
            onChange={(event) =>
              props.onMasterPasswordChange(event.target.value)
            }
          />
        </FormField>
      )}
      {props.asksMasterPassword && props.canUsePasskey && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={props.disabled}
          onClick={props.onPasskeyUnlock}
        >
          <KeyRoundIcon />
          {t("unlock.passkey")}
        </Button>
      )}
    </div>
  )
}

/** The vaults a new login is saved to: checked in a list when there are several, else picked. */
export function SaveTargetChoice(props: {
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
      {props.multiSave ? (
        <VaultChecklist
          vaults={props.vaults}
          checkedIds={props.checkedIds}
          disabled={props.disabled}
          onToggle={props.onToggle}
        />
      ) : (
        <VaultSelect
          vaults={props.vaults}
          value={props.target}
          onChange={props.onTargetChange}
          label={t("overlay.prompt.saveTo")}
          alignItemWithTrigger={false}
          {...props.selectProps}
        />
      )}
    </FormField>
  )
}

/** The new login's name; left empty, the login is named after its site. */
export function LoginNameField(props: {
  host: string
  value: string
  onChange: (value: string) => void
}) {
  const nameId = useId()
  return (
    <FormField size="sm" label={t("overlay.prompt.name")} htmlFor={nameId}>
      <Input
        id={nameId}
        value={props.value}
        placeholder={props.host}
        onChange={(event) => props.onChange(event.target.value)}
        autoComplete="off"
      />
    </FormField>
  )
}

/** The folder of the Bitwarden vault the new login goes in; null for none. */
export function FolderField(props: {
  folders: readonly Folder[]
  folderId: string | null
  onChange: (folderId: string | null) => void
  selectProps: SelectRoomProps
}) {
  const folderChoices = [
    { value: NO_FOLDER, label: t("overlay.prompt.noFolder") },
    ...nestedFolderChoices(props.folders).map((folder) => ({
      value: folder.id,
      label: folder.label,
    })),
  ]
  return (
    <FormField size="sm" label={t("overlay.prompt.folder")}>
      <Select
        value={props.folderId ?? NO_FOLDER}
        {...props.selectProps}
        onValueChange={(value) =>
          props.onChange(value === NO_FOLDER ? null : value)
        }
        items={folderChoices}
      >
        <SelectTrigger
          className="w-full min-w-0"
          aria-label={t("overlay.prompt.folder")}
        >
          <SelectValue />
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
export function PromptActions(props: {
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
      {props.waitingFor ? (
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {props.waitingFor}
        </p>
      ) : (
        <InlineButton
          className="text-xs text-muted-foreground hover:text-foreground"
          disabled={props.busy}
          onClick={props.onNever}
        >
          {t("overlay.prompt.never")}
        </InlineButton>
      )}
      <BusyButton
        type="submit"
        className="ml-auto"
        busy={props.busy}
        disabled={!props.readyToSubmit}
      >
        {props.submitLabel}
      </BusyButton>
    </div>
  )
}
