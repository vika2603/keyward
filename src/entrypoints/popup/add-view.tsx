import { ExternalLinkIcon, WandSparklesIcon } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { callBackground, type SaveTarget } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { isUnsupportedRequest } from "@/components/keyward/errors"
import { FormField } from "@/components/keyward/form-field"
import {
  notify,
  notifyError,
  requestOrNotify,
} from "@/components/keyward/notify"
import { PasswordStrengthMeter } from "@/components/keyward/password-strength-meter"
import { SecretInput } from "@/components/keyward/secret-input"
import { VaultSelect } from "@/components/keyward/vault-select"
import {
  confirmsWithSystem,
  keepsLoginDetails,
  needsPassword,
} from "@/components/keyward/vault-traits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { generatePassword } from "@/lib/generator"
import { t } from "@/lib/i18n"
import type {
  CustomField,
  NewLoginDetails,
  VaultInfo,
} from "@/lib/providers/types"
import { passwordOptionsFor } from "@/lib/settings"
import {
  hostOfSavedUri,
  isLoopbackHost,
  parseUrl,
  siteDomainOf,
} from "@/lib/site"
import { CodeKeyInput } from "./code-key-input"
import { CustomFieldsEditor } from "./custom-fields-editor"
import { BackHeader } from "./header"
import {
  FolderSelectField,
  OwnerAndCollectionsField,
  RepromptSwitchField,
} from "./item-organization-fields"
import { NoteForm } from "./note-form"
import { useDraftLock } from "./use-draft-lock"
import { loadAddDraft, saveAddDraft } from "./view-cache"

/** The places that can store a login are asked for once typing in the site pauses this long. */
const SITE_TYPING_DELAY_MS = 200

/**
 * The page's address as the website field starts: its host, or its origin on plain http, as a bare
 * host is read as https and a login saved for https is never offered on an http page.
 */
function siteFieldOf(pageUrl: string | undefined): string {
  const page = parseUrl(pageUrl)
  if (!page) return ""
  return page.protocol === "http:" ? page.origin : page.host
}

/**
 * The fields of a new login beyond its site, username and password, for a vault that keeps them:
 * a Bitwarden account. Apple's helper stores those three only.
 */
function LoginDetailsFields({
  vaultId,
  site,
  details,
  onChange,
}: {
  vaultId: string
  site: string
  details: NewLoginDetails
  onChange: (change: Partial<NewLoginDetails>) => void
}) {
  const { data: groups, error } = useBackgroundQuery("popup.groups", {
    vaultId,
  })
  const detailsSupported = !isUnsupportedRequest(error)
  if (!detailsSupported) return null

  return (
    <>
      <FormField label={t("popup.edit.name")} htmlFor="add-name">
        <Input
          id="add-name"
          value={details.name}
          placeholder={site}
          onChange={(event) => onChange({ name: event.target.value })}
          autoComplete="off"
        />
      </FormField>
      {groups && (
        <>
          <FolderSelectField
            folders={groups.folders}
            value={details.folderId}
            onChange={(folderId) => onChange({ folderId })}
          />
          <OwnerAndCollectionsField
            groups={groups}
            organizationId={details.organizationId ?? null}
            collectionIds={details.collectionIds ?? []}
            onChange={({ organizationId, collectionIds }) =>
              onChange({ organizationId, collectionIds })
            }
          />
        </>
      )}
      <FormField label={t("popup.edit.codeKey")} htmlFor="add-totp">
        <CodeKeyInput
          id="add-totp"
          value={details.totp}
          onChange={(totp) => onChange({ totp })}
        />
      </FormField>
      <FormField label={t("popup.detail.notes")} htmlFor="add-notes">
        <Textarea
          id="add-notes"
          rows={3}
          value={details.notes}
          onChange={(event) => onChange({ notes: event.target.value })}
        />
      </FormField>
      <FormField label={t("popup.detail.customFields")}>
        <CustomFieldsEditor
          fields={details.customFields}
          onChange={(customFields: CustomField[]) => onChange({ customFields })}
        />
      </FormField>
      <RepromptSwitchField
        checked={details.reprompt === true}
        onChange={(reprompt) => onChange({ reprompt })}
      />
    </>
  )
}

const EMPTY_DETAILS: Omit<NewLoginDetails, "folderId"> = {
  name: "",
  notes: "",
  totp: "",
  customFields: [],
}

/** The vault a new login goes to, and its folder there. */
interface Destination {
  vaultId: string | null
  folderId: string | null
  details: Omit<NewLoginDetails, "folderId">
}

function loginRequirements(
  targetVault: SaveTarget | undefined,
  site: string,
  username: string,
  password: string,
) {
  const apple = targetVault?.kind === "apple"
  const host = apple ? hostOfSavedUri(site) : null
  const reservedSite =
    host && (isLoopbackHost(host) || /\.(?:test|local|invalid)$/i.test(host))
  const keepsDetails = targetVault ? keepsLoginDetails(targetVault) : false
  const passwordRequired = targetVault ? needsPassword(targetVault) : false
  const hasCredential =
    Boolean(password) || (!passwordRequired && Boolean(username.trim()))
  const missingPassword =
    passwordRequired && !password && Boolean(username.trim())

  return {
    apple,
    host,
    reservedSite,
    keepsDetails,
    hasCredential,
    missingPassword,
    passwordRequired,
  }
}

/** A new login: its site, username, password and the vault it goes to. */
function AddLoginForm({
  onDone,
  vaultId: initialVault,
  folderId: initialFolder,
}: {
  onDone: () => void
  vaultId?: string
  folderId?: string
}) {
  const [site, setSite] = useState("")
  const [siteEdited, setSiteEdited] = useState(false)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [revealed, setRevealed] = useState(false)
  const [targets, setTargets] = useState<SaveTarget[] | null>(null)
  const [unsupported, setUnsupported] = useState<VaultInfo[]>([])
  const [destination, setDestination] = useState<Destination>({
    vaultId: initialVault ?? null,
    folderId: initialFolder ?? null,
    details: EMPTY_DETAILS,
  })
  const target = destination.vaultId
  useDraftLock(target, onDone)
  /**
   * Chooses the vault from the one chosen so far. A folder belongs to one account, so another
   * account starts outside every folder.
   */
  const chooseTarget = useCallback(
    (choose: (current: string | null) => string | null) =>
      setDestination((current) => {
        const vaultId = choose(current.vaultId)
        if (vaultId === current.vaultId) return current
        // Folder and organization IDs only have meaning in the previous account.
        const {
          organizationId: _owner,
          collectionIds: _collections,
          ...details
        } = current.details
        return { vaultId, folderId: null, details }
      }),
    [],
  )
  const { details } = destination
  const [draftLoaded, setDraftLoaded] = useState(false)
  const siteRef = useRef<HTMLInputElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const initialFocusDone = useRef(false)
  const request = useRef(0)
  const { busy, run } = useAction()
  const [saveAttempt, setSaveAttempt] = useState<string>(() =>
    crypto.randomUUID(),
  )

  useEffect(() => {
    void loadAddDraft().then((draft) => {
      if (
        draft &&
        (!initialVault ||
          (draft.initialVault ?? draft.vaultId) === initialVault)
      ) {
        setSiteEdited(true)
        setSite(draft.site)
        setUsername(draft.username)
        setPassword(draft.password)
        setDestination({
          vaultId: draft.vaultId,
          folderId: draft.folderId,
          details: draft.details,
        })
        if (draft.attempt) setSaveAttempt(draft.attempt)
      }
      setDraftLoaded(true)
    })
  }, [initialVault])

  useEffect(() => {
    if (!draftLoaded) return
    const hasContent =
      (siteEdited && Boolean(site.trim())) ||
      Boolean(username) ||
      Boolean(password) ||
      Boolean(details.name) ||
      Boolean(details.notes) ||
      Boolean(details.totp) ||
      details.customFields.length > 0
    void saveAddDraft(
      hasContent
        ? {
            initialVault,
            site,
            username,
            password,
            vaultId: destination.vaultId,
            folderId: destination.folderId,
            details,
            attempt: saveAttempt,
          }
        : null,
    )
  }, [
    draftLoaded,
    initialVault,
    siteEdited,
    site,
    username,
    password,
    destination,
    details,
    saveAttempt,
  ])

  useEffect(() => {
    const focusInitial = (prefilledSite: boolean) => {
      if (initialFocusDone.current || document.activeElement !== document.body)
        return
      initialFocusDone.current = true
      ;(prefilledSite ? usernameRef.current : siteRef.current)?.focus()
    }
    callBackground("popup.state", null).then(
      (state) => {
        const pageSite = siteFieldOf(state.page?.url)
        if (pageSite) setSite((current) => current || pageSite)
        focusInitial(Boolean(pageSite))
      },
      (error) => {
        focusInitial(false)
        notifyError(error)
      },
    )
  }, [])

  // Which places can store the login depends on the site, so the choice follows it as it is typed.
  useEffect(() => {
    const id = ++request.current
    const timer = setTimeout(
      () =>
        callBackground("popup.saveTargets", { site }).then(
          (result) => {
            if (id !== request.current) return
            setTargets(result.targets)
            setUnsupported(result.unsupported)
            chooseTarget((current) =>
              result.targets.some((candidate) => candidate.id === current)
                ? current
                : result.defaultTarget,
            )
          },
          (error) => {
            if (id !== request.current) return
            // The places found for the previous site may not take this one; this site's are unknown.
            setTargets(null)
            setUnsupported([])
            chooseTarget(() => null)
            notifyError(error)
          },
        ),
      // The first request runs at once; later ones wait for typing to pause.
      id === 1 ? 0 : SITE_TYPING_DELAY_MS,
    )
    return () => clearTimeout(timer)
  }, [site, chooseTarget])

  const generate = async () => {
    const generated = generatePassword(
      await passwordOptionsFor(hostOfSavedUri(site)),
    )
    setPassword(generated)
    setRevealed(true)
    await callBackground("generator.record", {
      password: generated,
      site,
    }).catch(() => {})
  }

  const save = async () => {
    if (!target || !canSave) return
    await run(async () => {
      await callBackground("popup.saveLogin", {
        vaultId: target,
        site,
        username,
        password,
        details: keepsDetails
          ? { ...details, folderId: destination.folderId }
          : undefined,
        attempt: saveAttempt,
      })
      await saveAddDraft(null)
      // The vault names a login without a name of its own after its site's host.
      const typedName = keepsDetails ? details.name.trim() : ""
      const savedName = typedName || hostOfSavedUri(site) || site
      notify(t("popup.add.saved", { name: savedName }), "success")
      onDone()
    })
  }

  const targetVault = targets?.find((candidate) => candidate.id === target)
  const {
    apple,
    host,
    reservedSite,
    keepsDetails,
    hasCredential,
    missingPassword,
    passwordRequired,
  } = loginRequirements(targetVault, site, username, password)
  const needsCollection =
    keepsDetails &&
    Boolean(details.organizationId) &&
    !details.collectionIds?.length
  const canSave = Boolean(
    target && site.trim() && hasCredential && !needsCollection,
  )
  // The Passwords app's own form also takes a title and notes, which Keyward cannot save there.
  const openNewPasswordSheet = () =>
    requestOrNotify(() =>
      callBackground("apple.openNewPasswordSheet", { site }),
    )
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        <FormField label={t("popup.add.site")} htmlFor="add-site">
          <Input
            id="add-site"
            ref={siteRef}
            value={site}
            onChange={(event) => {
              setSiteEdited(true)
              setSite(event.target.value)
            }}
            required
          />
          {reservedSite && (
            <p className="text-xs text-muted-foreground">
              {t("popup.add.appleLocalSite")}
            </p>
          )}
        </FormField>
        <FormField label={t("popup.add.username")} htmlFor="add-username">
          <Input
            id="add-username"
            ref={usernameRef}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
          />
          {apple && password && !username.trim() && (
            <p className="text-xs text-muted-foreground">
              {t("popup.add.appleAsksUsername")}
            </p>
          )}
        </FormField>
        <FormField label={t("popup.add.password")} htmlFor="add-password">
          <SecretInput
            id="add-password"
            showLabel={t("popup.detail.showPassword")}
            hideLabel={t("popup.detail.hidePassword")}
            shown={revealed}
            onShownChange={setRevealed}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required={passwordRequired}
            action={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("popup.add.generate")}
                title={t("popup.add.generate")}
                onClick={() => void generate()}
              >
                <WandSparklesIcon />
              </Button>
            }
          />
          {missingPassword && (
            <p className="text-xs text-muted-foreground">
              {t("popup.add.appleNeedsPassword")}
            </p>
          )}
          <PasswordStrengthMeter
            password={password}
            userInputs={[site, username, details.name]}
          />
        </FormField>
        <FormField label={t("popup.add.saveTo")}>
          <VaultSelect
            vaults={targets ?? []}
            value={target}
            onChange={(vaultId) => chooseTarget(() => vaultId)}
            label={t("popup.add.saveTo")}
          />
          {/* In a block of its own, so the field does not stretch the button across. */}
          {apple && (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-2 text-muted-foreground"
                onClick={() => void openNewPasswordSheet()}
              >
                <ExternalLinkIcon />
                {t("popup.add.openNewPasswordSheet")}
              </Button>
              {host && host !== siteDomainOf(host) && (
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {t("popup.add.appleCheckHost", { host })}
                </p>
              )}
            </div>
          )}
          <TargetsNote
            appleRefusesSite={unsupported.some(
              (vault) => vault.kind === "apple",
            )}
            noTarget={targets?.length === 0}
          />
        </FormField>
        {keepsDetails && target && (
          <LoginDetailsFields
            vaultId={target}
            site={site}
            details={{ ...details, folderId: destination.folderId }}
            onChange={({ folderId, ...change }) => {
              setDestination((current) => ({
                ...current,
                folderId: folderId === undefined ? current.folderId : folderId,
                details: { ...current.details, ...change },
              }))
            }}
          />
        )}
        {busy && targetVault && confirmsWithSystem(targetVault) && (
          <p className="text-xs text-muted-foreground">
            {t("popup.add.confirmOnMac")}
          </p>
        )}
      </div>
      <Separator />
      <div className="px-4 pt-2.5 pb-3">
        <BusyButton
          type="submit"
          className="w-full"
          busy={busy}
          disabled={!canSave}
        >
          {t("popup.add.save")}
        </BusyButton>
      </div>
    </form>
  )
}

type AddKind = "login" | "note"

/** Adds a login, or a secure note when a ready vault keeps notes. */
export function AddView({
  onBack,
  vaultId,
  folderId,
  startWithNote,
}: {
  onBack: () => void
  vaultId?: string
  folderId?: string
  startWithNote?: boolean
}) {
  const [kind, setKind] = useState<AddKind>(startWithNote ? "note" : "login")
  // Without targets, as when the request fails, the view offers logins only.
  const { data: noteTargets, error: noteError } = useBackgroundQuery(
    "popup.noteTargets",
    null,
  )

  const notesPossible = noteTargets !== null && noteTargets.length > 0
  const pendingNote =
    kind === "note" && noteTargets === null && noteError === null
  const showNote = kind === "note" && notesPossible
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        title={
          showNote || pendingNote
            ? t("popup.note.addTitle")
            : t("popup.add.title")
        }
        bordered={!notesPossible}
        onBack={onBack}
      />
      {notesPossible && (
        <div className="px-4 pb-1.5">
          <Tabs
            value={kind}
            onValueChange={(value) => setKind(value as AddKind)}
          >
            <TabsList className="w-full">
              <TabsTrigger value="login">{t("popup.add.login")}</TabsTrigger>
              <TabsTrigger value="note">{t("popup.add.note")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      )}
      {showNote ? (
        <NoteForm
          target={{ mode: "create", targets: noteTargets, vaultId, folderId }}
          onDone={onBack}
        />
      ) : (
        !pendingNote && (
          <AddLoginForm onDone={onBack} vaultId={vaultId} folderId={folderId} />
        )
      )}
    </div>
  )
}

/** Why the login has fewer places to go, or none: Apple refusing the site, or no place. */
function TargetsNote({
  appleRefusesSite,
  noTarget,
}: {
  appleRefusesSite: boolean
  noTarget: boolean
}) {
  if (appleRefusesSite)
    return (
      <p className="text-xs text-muted-foreground">
        {t("error.apple.unsupportedSite")}
      </p>
    )
  if (noTarget)
    return (
      <p className="text-xs text-muted-foreground">{t("popup.add.noTarget")}</p>
    )
  return null
}
