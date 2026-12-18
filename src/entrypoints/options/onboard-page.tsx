import { ChevronLeftIcon, KeyRoundIcon } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { callBackground, VAULTS_CHANGED_KEY } from "@/background/api"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
import { notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import type { SecondStepMethod } from "@/lib/providers/bitwarden/auth"
import type {
  PendingSignInView,
  SignInOutcome,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  isCloudServer,
  tryNormalizeServerAddress,
} from "@/lib/providers/bitwarden/server"
import { navigate } from "./navigation"
import { ChoiceSelect } from "./parts"
import {
  lastServerItem,
  selfHostedEndpointsItem,
  selfHostedServerItem,
} from "./remembered-server"
import {
  type SelfHostedServer,
  type ServerChoice,
  ServerPicker,
  serverAddressOf,
  serverChoiceOf,
} from "./server-picker"

function methodTexts(): Record<
  SecondStepMethod,
  { name: string; hint: string }
> {
  return {
    securityKey: {
      name: t("options.onboard.method.securityKey"),
      hint: t("options.onboard.method.securityKeyHint"),
    },
    authenticator: {
      name: t("options.onboard.method.authenticator"),
      hint: t("options.onboard.method.authenticatorHint"),
    },
    email: {
      name: t("options.onboard.method.email"),
      hint: t("options.onboard.method.emailHint"),
    },
    recoveryCode: {
      name: t("options.onboard.method.recoveryCode"),
      hint: t("options.onboard.method.recoveryCodeHint"),
    },
    newDevice: {
      name: t("options.onboard.method.newDevice"),
      hint: t("options.onboard.method.newDeviceHint"),
    },
  }
}

/** Signs in to a Bitwarden account; Passwords is paired from the popup when it is used. */
export function OnboardPage() {
  const done = () => navigate("vaults")

  return (
    <div className="flex min-h-screen flex-col items-center bg-canvas px-4 pt-8 pb-16">
      <main className="flex w-full max-w-[420px] flex-col gap-4">
        <div>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 text-muted-foreground"
            onClick={done}
          >
            <ChevronLeftIcon />
            {t("options.onboard.backToSettings")}
          </Button>
        </div>
        <header className="flex flex-col items-center gap-1.5 pb-2 text-center">
          <div className="mb-2 flex size-12 items-center justify-center rounded-xl border border-border/80 bg-card shadow-2xs">
            <BrandIcon kind="bitwarden" className="size-6" />
          </div>
          <h1 className="text-2xl leading-8 font-semibold tracking-tight">
            {t("options.onboard.title")}
          </h1>
        </header>
        <section className="rounded-xl border border-border/80 bg-card p-5 shadow-2xs">
          <SignIn onSignedIn={done} />
        </section>
      </main>
    </div>
  )
}

/** An address as saved by an earlier version, normalized; empty when it is not an address. */
function savedAddress(address: string): string {
  return tryNormalizeServerAddress(address) ?? ""
}

/** The sign-in form of a Bitwarden account with its second step; the welcome page shows it too. */
export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [serverReady, setServerReady] = useState(false)
  const [serverChoice, setServerChoice] = useState<ServerChoice>("us")
  const [selfHosted, setSelfHosted] = useState<SelfHostedServer>({
    address: "",
    endpoints: {},
  })
  /** The self-hosted servers of the signed-in accounts, offered as choices. */
  const [knownServers, setKnownServers] = useState<SelfHostedServer[]>([])
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState<PendingSignInView | null>(null)
  const [method, setMethod] = useState<SecondStepMethod | null>(null)
  const [code, setCode] = useState("")
  const { busy, run: runAction } = useAction()
  /** Whether the running step is the passkey sign-in, whose button then shows the run. */
  const [passkeyRunning, setPasskeyRunning] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const ids = useId()

  const choose = (next: SecondStepMethod) => {
    setMethod(next)
    if (next === "email") {
      callBackground("bitwarden.sendEmailCode", null).catch(notifyError)
    }
  }

  const showSecondStep = (view: PendingSignInView) => {
    setPending(view)
    setCode("")
    const first = view.methods[0]
    if (first) choose(first)
  }

  useEffect(() => {
    callBackground("bitwarden.accounts", null).then(
      (accounts) => {
        const servers = new Map<string, SelfHostedServer>()
        for (const account of accounts)
          if (!isCloudServer(account.server) && !servers.has(account.server))
            servers.set(account.server, {
              address: account.server,
              endpoints: account.endpoints ?? {},
            })
        setKnownServers([...servers.values()])
      },
      () => {
        // Without the accounts, only the last server set up is offered.
      },
    )
    Promise.all([
      callBackground("bitwarden.pendingSignIn", null),
      lastServerItem.getValue(),
      selfHostedServerItem.getValue(),
      selfHostedEndpointsItem.getValue(),
    ])
      .then(([view, lastServer, savedUrl, savedEndpoints]) => {
        const server = view ? view.server : savedAddress(lastServer)
        const choice = serverChoiceOf(server)
        setServerChoice(choice)
        setServerReady(true)
        setSelfHosted(
          choice === "selfHosted"
            ? {
                address: server,
                endpoints: view ? (view.endpoints ?? {}) : savedEndpoints,
              }
            : { address: savedAddress(savedUrl), endpoints: savedEndpoints },
        )
        if (view) {
          setEmail(view.email)
          setPending(view)
          setMethod(view.methods[0] ?? null)
        }
      })
      .catch(notifyError)
  }, [])

  /** Runs a sign-in step; a failure shows as a toast and selects `onErrorField` to type again. */
  const run = (
    task: () => Promise<void>,
    onErrorField?: HTMLInputElement | null,
  ) =>
    runAction(async () => {
      try {
        await task()
      } catch (error) {
        onErrorField?.focus()
        onErrorField?.select()
        throw error
      }
    })

  const server = serverAddressOf(serverChoice, selfHosted)
  const endpoints =
    serverChoice === "selfHosted" ? selfHosted.endpoints : undefined
  const missingServer = serverChoice === "selfHosted" && !server
  const [showAccounts, setShowAccounts] = useState(false)
  const accountsRef = useRef<HTMLFieldSetElement>(null)
  const {
    data: saved,
    reload,
    update,
  } = useBackgroundQuery(
    "bitwarden.passwordsLogins",
    { server, endpoints },
    { enabled: serverReady && !missingServer && !pending },
  )
  useEffect(() => {
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) reload()
    }
    browser.storage.onChanged.addListener(changed)
    const stop = onVaultLock(() => {
      setShowAccounts(false)
      update(() => [])
      reload()
    })
    return () => {
      stop()
      browser.storage.onChanged.removeListener(changed)
    }
  }, [reload, update])
  if (pending && method) {
    const methods = methodTexts()
    const usesSecurityKey = method === "securityKey"
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            if (method === "securityKey")
              await callBackground("bitwarden.signInWithSecurityKey", null)
            else
              await callBackground("bitwarden.submitSecondStep", {
                method,
                code,
              })
            onSignedIn()
          }, codeRef.current)
        }}
      >
        <Field>
          <Label htmlFor={`${ids}-method`}>
            {t("options.onboard.secondStep.method")}
          </Label>
          <ChoiceSelect
            id={`${ids}-method`}
            names={pending.methods.map((candidate) => [
              candidate,
              methods[candidate].name,
            ])}
            value={method}
            onChange={choose}
            label={t("options.onboard.secondStep.method")}
            className="w-full"
          />
        </Field>
        {usesSecurityKey ? (
          <p className="text-xs text-muted-foreground">
            {methods[method].hint}
          </p>
        ) : (
          <Field>
            <Label htmlFor={`${ids}-code`}>
              {t("options.onboard.secondStep.code")}
            </Label>
            <Input
              id={`${ids}-code`}
              ref={codeRef}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="one-time-code"
              spellCheck={false}
              autoFocus
            />
            <span className="text-xs text-muted-foreground">
              {methods[method].hint}
            </span>
          </Field>
        )}
        <div className="flex flex-col gap-2">
          {usesSecurityKey ? (
            <BusyButton
              type="submit"
              className="w-full"
              busy={busy}
              icon={<KeyRoundIcon />}
            >
              {t("options.onboard.secondStep.useSecurityKey")}
            </BusyButton>
          ) : (
            <BusyButton
              type="submit"
              className="w-full"
              busy={busy}
              disabled={!code.trim()}
            >
              {t("options.onboard.secondStep.submit")}
            </BusyButton>
          )}
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={() => {
              callBackground("bitwarden.cancelSignIn", null).catch(notifyError)
              setPending(null)
              setMethod(null)
            }}
          >
            {t("options.onboard.secondStep.startOver")}
          </Button>
        </div>
      </form>
    )
  }

  const finish = async (outcome: SignInOutcome) => {
    setPassword("")
    await lastServerItem.setValue(server)
    if (outcome.kind === "signedIn") onSignedIn()
    else showSecondStep(outcome.pending)
  }
  const matches =
    saved?.filter((account) =>
      account.email.toLowerCase().includes(email.trim().toLowerCase()),
    ) ?? []
  const accountsVisible =
    showAccounts && matches.length > 0 && !busy && !password
  const chooseAccount = (loginId: string, address: string) => {
    setShowAccounts(false)
    setEmail(address)
    void run(async () => {
      await finish(
        await callBackground("bitwarden.signInFromPasswords", {
          server,
          endpoints,
          loginId,
        }),
      )
    }, passwordRef.current)
  }
  const offerAccounts = () => setShowAccounts(true)
  const signingInWithPassword = busy && !passkeyRunning
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          const outcome = await callBackground("bitwarden.signIn", {
            server,
            endpoints,
            email,
            password,
          })
          await finish(outcome)
        }, passwordRef.current)
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrows move between the inputs and account buttons. */}
      <div
        className="relative flex flex-col gap-4"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setShowAccounts(false)
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && accountsVisible) {
            event.preventDefault()
            if (accountsRef.current?.contains(event.target as Node))
              passwordRef.current?.focus()
            setShowAccounts(false)
          }
          if (
            (event.key !== "ArrowDown" && event.key !== "ArrowUp") ||
            !matches.length ||
            busy ||
            password ||
            event.nativeEvent.isComposing
          )
            return
          event.preventDefault()
          setShowAccounts(true)
          const step = event.key === "ArrowDown" ? 1 : -1
          requestAnimationFrame(() => {
            const buttons = [
              ...(accountsRef.current?.querySelectorAll("button") ?? []),
            ]
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            )
            const first = step > 0 ? 0 : buttons.length - 1
            const next =
              index < 0
                ? first
                : (index + step + buttons.length) % buttons.length
            buttons[next]?.focus()
          })
        }}
      >
        <Field>
          <Label htmlFor={`${ids}-email`}>
            {t("options.onboard.signIn.email")}
          </Label>
          <Input
            id={`${ids}-email`}
            type="email"
            value={email}
            readOnly={busy}
            onClick={offerAccounts}
            onChange={(event) => {
              setEmail(event.target.value)
              offerAccounts()
            }}
            autoComplete="username"
            autoFocus={!email}
            required
          />
        </Field>
        <Field>
          <Label htmlFor={`${ids}-password`}>
            {t("options.onboard.signIn.masterPassword")}
          </Label>
          <SecretInput
            id={`${ids}-password`}
            ref={passwordRef}
            value={password}
            readOnly={busy}
            onClick={offerAccounts}
            onChange={(event) => {
              setPassword(event.target.value)
              setShowAccounts(false)
            }}
            action={
              !password &&
              matches.length > 0 && (
                <Button
                  variant="ghost"
                  type="button"
                  size="icon-sm"
                  aria-label={t("options.onboard.signIn.passwords")}
                  aria-expanded={accountsVisible}
                  disabled={busy}
                  onClick={() => setShowAccounts(!accountsVisible)}
                >
                  <BrandIcon kind="apple" />
                </Button>
              )
            }
            autoComplete="current-password"
            autoFocus={Boolean(email)}
            required
          />
        </Field>
        {accountsVisible && (
          <fieldset
            ref={accountsRef}
            aria-label={t("options.onboard.signIn.passwords")}
            className="absolute top-full z-10 mt-1.5 max-h-52 w-full overflow-y-auto rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-md"
          >
            <div className="flex items-center gap-2 px-2.5 py-1.5 text-sm font-medium text-muted-foreground">
              <BrandIcon kind="apple" />
              {t("options.onboard.signIn.passwords")}
            </div>
            {matches.map((account) => (
              <button
                type="button"
                key={account.loginId}
                onClick={() => chooseAccount(account.loginId, account.email)}
                className="flex w-full flex-col gap-0.5 rounded-sm px-2.5 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25"
              >
                <span
                  className="max-w-full truncate font-medium"
                  title={account.email}
                >
                  {account.email}
                </span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {account.host}
                </span>
              </button>
            ))}
          </fieldset>
        )}
      </div>
      <BusyButton
        type="submit"
        className="w-full"
        busy={signingInWithPassword}
        disabled={busy || !email || !password || missingServer}
      >
        {signingInWithPassword
          ? t("options.onboard.signIn.busy")
          : t("options.onboard.signIn.submit")}
      </BusyButton>
      <BusyButton
        type="button"
        variant="outline"
        className="w-full"
        busy={passkeyRunning}
        disabled={busy || missingServer}
        icon={<KeyRoundIcon />}
        onClick={() =>
          void run(async () => {
            setPasskeyRunning(true)
            try {
              await callBackground("bitwarden.signInWithPasskey", {
                server,
                endpoints,
              })
              await lastServerItem.setValue(server)
              onSignedIn()
            } finally {
              setPasskeyRunning(false)
            }
          })
        }
      >
        {t("options.onboard.signIn.passkey")}
      </BusyButton>
      <ServerPicker
        choice={serverChoice}
        selfHosted={selfHosted}
        known={knownServers}
        disabled={busy}
        onChoose={(choice) => {
          setShowAccounts(false)
          setServerChoice(choice)
        }}
        onSelfHosted={(next) => {
          setShowAccounts(false)
          setSelfHosted(next)
          setServerChoice("selfHosted")
          void selfHostedServerItem.setValue(next.address)
          void selfHostedEndpointsItem.setValue(next.endpoints)
        }}
      />
    </form>
  )
}
