import { ChevronLeftIcon, KeyRoundIcon } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { callBackground } from "@/background/api"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
import { errorCodeOf } from "@/components/keyward/errors"
import { notify, notifyError } from "@/components/keyward/notify"
import { useReplaceableRequest } from "@/components/keyward/replaceable-request"
import { SecretInput } from "@/components/keyward/secret-input"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import type { SecondStepMethod } from "@/lib/providers/bitwarden/auth"
import type {
  PendingSignInView,
  SignInOutcome,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import { serverHost } from "@/lib/providers/bitwarden/server"
import { AccountField } from "./account-field"
import { navigate } from "./navigation"
import { ChoiceSelect } from "./parts"
import {
  type PasswordsAccount,
  passwordsAccountsFor,
  usePasswordsOffer,
  waitsForPairing,
} from "./passwords-accounts"
import { usePasswordsPairing } from "./passwords-pairing"
import { PasswordsSignIn } from "./passwords-sign-in"
import {
  lastServerItem,
  selfHostedEndpointsItem,
  selfHostedServerItem,
} from "./remembered-server"
import {
  type SelfHostedServer,
  ServerPicker,
  type SignInTarget,
  signInTarget,
  signInTargets,
} from "./server-picker"
import { EMPTY_START, loadSignInStart, type SignInStart } from "./sign-in-start"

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
  const [serverSlot, setServerSlot] = useState<HTMLElement | null>(null)

  return (
    <div className="flex min-h-screen flex-col items-center bg-canvas px-4 pt-8 pb-16">
      {/* Shows in one piece once its form has loaded. */}
      <main className="invisible flex w-full max-w-[420px] flex-col gap-4 has-[form]:visible">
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
          <BrandIcon kind="bitwarden" className="mb-2 size-12" />
          <h1 className="text-2xl leading-8 font-semibold tracking-tight">
            {t("options.onboard.title")}
          </h1>
        </header>
        <section className="rounded-xl border border-border/80 bg-card p-5 shadow-2xs">
          <SignIn onSignedIn={done} serverSlot={serverSlot} />
        </section>
        <div ref={setServerSlot} className="empty:hidden" />
      </main>
    </div>
  )
}

/** The sign-in form of a Bitwarden account with its second step; the welcome page shows it too. */
export function SignIn({
  onSignedIn,
  serverSlot,
}: {
  onSignedIn: () => void
  /** Where the server row stands outside the form; without one it ends the form. */
  serverSlot?: HTMLElement | null
}) {
  const [start, setStart] = useState<SignInStart | null>(null)
  useEffect(() => {
    loadSignInStart().then(setStart, (error) => {
      notifyError(error)
      setStart(EMPTY_START)
    })
  }, [])
  return (
    start && (
      <SignInForm
        start={start}
        onSignedIn={onSignedIn}
        serverSlot={serverSlot}
      />
    )
  )
}

function SignInForm({
  start,
  onSignedIn,
  serverSlot,
}: {
  start: SignInStart
  onSignedIn: () => void
  serverSlot?: HTMLElement | null
}) {
  const [serverChoice, setServerChoice] = useState(start.serverChoice)
  const [selfHosted, setSelfHosted] = useState(start.selfHosted)
  const [email, setEmail] = useState(start.pending?.email ?? "")
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState(start.pending)
  const [method, setMethod] = useState(start.pending?.methods[0] ?? null)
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

  const target = signInTarget(serverChoice, selfHosted)
  const chooseSelfHosted = (server: SelfHostedServer) => {
    setSelfHosted(server)
    setServerChoice("selfHosted")
    void selfHostedServerItem.setValue(server.address)
    void selfHostedEndpointsItem.setValue(server.endpoints)
  }
  const passwordsRequests = useReplaceableRequest()
  const [waitingForPasswords, setWaitingForPasswords] = useState(false)
  /** The server whose list of several Passwords accounts is open. */
  const [passwordsListFor, setPasswordsListFor] = useState<string | null>(null)
  // Asked for every server at once, so that choosing another shows its accounts without a wait.
  const passwords = usePasswordsOffer(
    signInTargets(start.knownServers, selfHosted),
    start.passwords,
  )
  const targetAccounts = passwords.accounts.filter(
    (account) => account.target.server === target?.server,
  )
  const awaitsPairing =
    target !== null && waitsForPairing(passwords, target.server)
  const finish = async (server: string, outcome: SignInOutcome) => {
    setPassword("")
    await lastServerItem.setValue(server)
    if (outcome.kind === "signedIn") onSignedIn()
    else showSecondStep(outcome.pending)
  }
  /** The password goes from Passwords to the server and never comes to this page. */
  const signInFromPasswords = async (account: PasswordsAccount) => {
    const request = passwordsRequests.begin()
    if (request === null) return
    setEmail(account.email)
    setWaitingForPasswords(true)
    try {
      const outcome = await callBackground("bitwarden.signInFromPasswords", {
        ...account.target,
        loginId: account.loginId,
      })
      await finish(account.target.server, outcome)
    } catch (error) {
      notifyError(error)
      const wasAskedAgain = errorCodeOf(error) === "cancelled"
      if (!wasAskedAgain) passwordRef.current?.focus()
    } finally {
      if (passwordsRequests.end(request)) setWaitingForPasswords(false)
    }
  }
  /** Goes on with what the pairing was for, now that Passwords lists the server's accounts. */
  const signInAfterPairing = async (paired: SignInTarget) => {
    const [only, ...others] = await passwordsAccountsFor([paired])
    if (!only)
      notify(
        t("options.onboard.signIn.noPasswordsAccount", {
          host: serverHost(paired.server),
        }),
      )
    else if (others.length) setPasswordsListFor(paired.server)
    else await signInFromPasswords(only)
  }
  const pairPasswords = usePasswordsPairing(
    target,
    (paired) => void signInAfterPairing(paired),
  )
  const typedEmail = email.trim().toLowerCase()
  const accountsLikeEmail = targetAccounts.filter((account) =>
    account.email.toLowerCase().includes(typedEmail),
  )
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

  const signInWithPasskey = () =>
    run(async () => {
      if (!target) return
      setPasskeyRunning(true)
      try {
        await callBackground("bitwarden.signInWithPasskey", target)
        await lastServerItem.setValue(target.server)
        onSignedIn()
      } finally {
        setPasskeyRunning(false)
      }
    })
  const signingInWithPassword = busy && !passkeyRunning
  const serverPicker = (
    <ServerPicker
      choice={serverChoice}
      selfHosted={selfHosted}
      known={start.knownServers}
      disabled={busy}
      onChoose={setServerChoice}
      onSelfHosted={chooseSelfHosted}
    />
  )
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          if (!target) return
          const outcome = await callBackground("bitwarden.signIn", {
            ...target,
            email,
            password,
          })
          await finish(target.server, outcome)
        }, passwordRef.current)
      }}
    >
      <Field>
        <Label htmlFor={`${ids}-email`}>
          {t("options.onboard.signIn.email")}
        </Label>
        <AccountField
          field={
            <Input
              id={`${ids}-email`}
              type="email"
              autoComplete="username"
              autoFocus={!email}
              required
            />
          }
          value={email}
          onValueChange={setEmail}
          accounts={accountsLikeEmail}
          readOnly={busy}
          onChoose={(account) => void signInFromPasswords(account)}
        />
      </Field>
      <Field>
        <Label htmlFor={`${ids}-password`}>
          {t("options.onboard.signIn.masterPassword")}
        </Label>
        <AccountField
          field={
            <SecretInput
              id={`${ids}-password`}
              ref={passwordRef}
              autoComplete="current-password"
              autoFocus={Boolean(email)}
              required
            />
          }
          value={password}
          onValueChange={setPassword}
          accounts={password ? [] : targetAccounts}
          readOnly={busy}
          onChoose={(account) => void signInFromPasswords(account)}
        />
      </Field>
      <BusyButton
        type="submit"
        className="w-full"
        busy={signingInWithPassword}
        disabled={busy || !email || !password || !target}
      >
        {signingInWithPassword
          ? t("options.onboard.signIn.busy")
          : t("options.onboard.signIn.submit")}
      </BusyButton>
      <div className="flex flex-col gap-3">
        <PasswordsSignIn
          accounts={targetAccounts}
          awaitsPairing={awaitsPairing}
          disabled={busy}
          waiting={waitingForPasswords}
          listOpen={target !== null && passwordsListFor === target.server}
          onListOpenChange={(open) =>
            setPasswordsListFor(open && target ? target.server : null)
          }
          onChoose={(account) => void signInFromPasswords(account)}
          onPair={pairPasswords}
        />
        <BusyButton
          type="button"
          variant="outline"
          className="w-full"
          busy={passkeyRunning}
          disabled={busy || !target}
          icon={<KeyRoundIcon />}
          onClick={() => void signInWithPasskey()}
        >
          {t("options.onboard.signIn.passkey")}
        </BusyButton>
      </div>
      {serverSlot === undefined
        ? serverPicker
        : serverSlot && createPortal(serverPicker, serverSlot)}
    </form>
  )
}
