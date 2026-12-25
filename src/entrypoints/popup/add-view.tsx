import { ExternalLinkIcon } from "lucide-react"
import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { callBackground, type SaveTarget } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { isUnsupportedRequest } from "@/components/keyward/errors"
import { FormField } from "@/components/keyward/form-field"
import { HeldContent } from "@/components/keyward/held-content"
import { InlineButton } from "@/components/keyward/inline-button"
import {
  notify,
  notifyError,
  requestOrNotify,
} from "@/components/keyward/notify"
import { VaultSelect } from "@/components/keyward/vault-select"
import {
  confirmsWithSystem,
  keepsLoginDetails,
  needsPassword,
  needsUsernameAndSite,
} from "@/components/keyward/vault-traits"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type { CustomField, NewLoginDetails } from "@/lib/providers/types"
import {
  hostOfSavedUri,
  isLoopbackHost,
  parseUrl,
  siteDomainOf,
} from "@/lib/site"
import { RECORD_KINDS, type RecordKind } from "@/lib/vault-record"
import { CodeKeyInput } from "./code-key-input"
import { CustomFieldsEditor } from "./custom-fields-editor"
import { EditablePasswordField } from "./editable-password-field"
import { BackHeader } from "./header"
import {
  FolderSelectField,
  OwnerAndCollectionsField,
  RepromptSwitchField,
} from "./item-organization-fields"
import { NoteForm } from "./note-form"
import { useDraftLock } from "./use-draft-lock"
import { useSaveTargets } from "./use-save-targets"
import { loadAddDraft, saveAddDraft } from "./view-cache"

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
  const {
    data: groups,
    error,
    reload,
  } = useBackgroundQuery("popup.groups", {
    vaultId,
  })
  const detailsSupported = !isUnsupportedRequest(error)
  if (!detailsSupported) return null

  return (
    // Drawn together with the folders, which would push the fields after them down.
    <HeldContent ready={groups !== null || error !== null}>
      <FormField label={t("popup.edit.name")} htmlFor="add-name">
        <Input
          id="add-name"
          value={details.name}
          placeholder={site}
          required={!site.trim()}
          onChange={(event) => onChange({ name: event.target.value })}
          autoComplete="off"
        />
      </FormField>
      {groups && (
        <>
          <FolderSelectField
            vaultId={vaultId}
            onCreated={reload}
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
    </HeldContent>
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
  const asksUsername = targetVault && needsUsernameAndSite(targetVault)
  const host = asksUsername ? hostOfSavedUri(site) : null
  const reservedSite =
    host && (isLoopbackHost(host) || /\.(?:test|local|invalid)$/i.test(host))
  const keepsDetails = targetVault ? keepsLoginDetails(targetVault) : false
  const passwordRequired = targetVault ? needsPassword(targetVault) : false
  const hasCredential =
    Boolean(password) || (!passwordRequired && Boolean(username.trim()))
  const missingPassword =
    passwordRequired && !password && Boolean(username.trim())

  return {
    asksUsername,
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
  hidden,
  onDone,
  onLocked,
  vaultId: initialVault,
  folderId: initialFolder,
}: {
  hidden: boolean
  onDone: () => void
  /** The vault chosen for the login locked. */
  onLocked: () => void
  vaultId?: string
  folderId?: string
}) {
  // An explicitly cleared website must stay empty when the page or draft loads.
  const [editedSite, setSite] = useState<string | null>(null)
  const [pageSite, setPageSite] = useState<string | null>(null)
  const site = editedSite ?? pageSite ?? ""
  const siteEdited = editedSite !== null
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [revealed, setRevealed] = useState(false)
  const [destination, setDestination] = useState<Destination>({
    vaultId: initialVault ?? null,
    folderId: initialFolder ?? null,
    details: EMPTY_DETAILS,
  })
  const target = destination.vaultId
  useDraftLock(target, onLocked)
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
    callBackground("popup.state", { pageOnly: true }).then(
      (state) => {
        const prefill = siteFieldOf(state.page?.url)
        setPageSite(prefill)
        focusInitial(Boolean(prefill))
      },
      (error) => {
        setPageSite("")
        focusInitial(false)
        notifyError(error)
      },
    )
  }, [])

  const { targets, unsupported, looked } = useSaveTargets(
    draftLoaded && pageSite !== null ? site : null,
    chooseTarget,
  )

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
    asksUsername,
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
  const optionalSite = targetVault?.kind === "bitwarden" && keepsDetails
  const canSave = Boolean(
    targetVault &&
      (site.trim() || (optionalSite && details.name.trim())) &&
      hasCredential &&
      !needsCollection,
  )
  // The Passwords app's own form also takes a title and notes, which Keyward cannot save there.
  const openNewPasswordSheet = () =>
    requestOrNotify(() =>
      callBackground("apple.openNewPasswordSheet", { site }),
    )
  return (
    <form
      hidden={hidden}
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
            onChange={(event) => setSite(event.target.value)}
            placeholder={optionalSite ? t("popup.add.siteOptional") : undefined}
            required={!optionalSite}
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
          {asksUsername && password && !username.trim() && (
            <p className="text-xs text-muted-foreground">
              {t("popup.add.appleAsksUsername")}
            </p>
          )}
        </FormField>
        <EditablePasswordField
          id="add-password"
          label={t("popup.add.password")}
          value={password}
          onChange={setPassword}
          shown={revealed}
          onShownChange={setRevealed}
          getHost={() => hostOfSavedUri(site)}
          historySite={site}
          userInputs={[site, username, details.name]}
          required={passwordRequired}
        >
          {missingPassword && (
            <p className="text-xs text-muted-foreground">
              {t("popup.add.appleNeedsPassword")}
            </p>
          )}
        </EditablePasswordField>
        <FormField label={t("popup.add.saveTo")}>
          <VaultSelect
            vaults={targets ?? []}
            loading={!looked}
            value={target}
            onChange={(vaultId) => chooseTarget(() => vaultId)}
            label={t("popup.add.saveTo")}
          />
          {/* In a block of its own, so the field does not stretch the button across. */}
          {targetVault?.kind === "apple" && (
            <div>
              <InlineButton
                className="text-muted-foreground hover:text-foreground"
                onClick={() => void openNewPasswordSheet()}
              >
                <ExternalLinkIcon />
                {t("popup.add.openNewPasswordSheet")}
              </InlineButton>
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
        {!hidden && keepsDetails && target && (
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

type AddKind = "login" | "note" | RecordKind

/** Adds a login, or a secure note when a ready vault keeps notes. */
export function AddView({
  onBack,
  onDone,
  vaultId,
  folderId,
  startWithNote,
  startRecord,
}: {
  onBack: () => void
  onDone: () => void
  vaultId?: string
  folderId?: string
  startWithNote?: boolean
  startRecord?: RecordKind
}) {
  const [kind, setKind] = useState<AddKind>(
    startRecord ?? (startWithNote ? "note" : "login"),
  )
  // Without targets, as when the request fails, the view offers logins only.
  const { data: noteTargets, error: noteError } = useBackgroundQuery(
    "popup.noteTargets",
    null,
  )

  // The tabs sit above the form, which waits to learn whether there are any.
  const settled = noteTargets !== null || noteError !== null
  const notesPossible = noteTargets !== null && noteTargets.length > 0
  const recordKind = kind === "note" || kind === "login" ? undefined : kind
  const standardTitle =
    kind === "note" && (notesPossible || !settled)
      ? t("popup.note.addTitle")
      : t("popup.add.title")
  const showNote = kind !== "login" && notesPossible
  /** Whether the login form has been in view; it drops a draft that is not for its account. */
  const [loginShown, setLoginShown] = useState(false)
  if (settled && !showNote && !loginShown) setLoginShown(true)
  /** Counts the login forms: a new one drops what was typed for a vault that locked. */
  const [loginForm, renewLoginForm] = useReducer(
    (count: number) => count + 1,
    0,
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        title={
          recordKind && notesPossible
            ? t(`popup.record.${recordKind}`)
            : standardTitle
        }
        bordered={settled && !notesPossible}
        onBack={onBack}
      />
      {notesPossible && (
        <div className="px-4 pb-1.5">
          <Tabs
            value={kind}
            onValueChange={(value) => setKind(value as AddKind)}
          >
            <TabsList className="w-full [&_button]:text-xs [&_button]:px-1">
              <TabsTrigger value="login">{t("popup.add.login")}</TabsTrigger>
              <TabsTrigger value="note">{t("popup.add.note")}</TabsTrigger>
              {RECORD_KINDS.map((type) => (
                <TabsTrigger key={type} value={type}>
                  {t(`popup.record.${type}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      {showNote && (
        <NoteForm
          key={kind}
          target={{
            mode: "create",
            recordKind,
            targets: noteTargets,
            vaultId,
            folderId,
          }}
          onDone={onDone}
        />
      )}
      {/* Stays mounted behind the note, so that coming back finds it as it was. */}
      {loginShown && (
        <AddLoginForm
          key={loginForm}
          hidden={showNote}
          onDone={onDone}
          onLocked={showNote ? renewLoginForm : onDone}
          vaultId={vaultId}
          folderId={folderId}
        />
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
