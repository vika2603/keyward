import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { callBackground } from "@/background/api"
import { isUnsupportedRequest } from "@/components/keyward/errors"
import { notifyError } from "@/components/keyward/notify"
import { useAction } from "@/hooks/use-action"
import {
  defaultGeneratorChoices,
  type GeneratorChoices,
  type GeneratorKind,
  type GeneratorOptions,
  generatedItem,
  generatePassphrase,
  generatePassword,
  generateUsername,
  generatorChoicesItem,
  loadWords,
  needsSymbols,
  type PassphraseOptions,
  type ShownValues,
  samePasswordOptions,
  type UsernameOptions,
} from "@/lib/generator"
import { isPoppedOut } from "../pop-out"
import { usePasswordProfile } from "./use-password-profile"

/**
 * When a shown value enters the history: at once, or, for a value that follows an option as it
 * changes, once no other value replaces it for a moment.
 */
type Recording = "now" | "whenSettled"

/**
 * Puts a shown value in the history. A background from before the history kept every value lacks
 * the request; copying still records the value there, so the generator carries on without it.
 */
export async function recordShown(
  value: string,
  kind: GeneratorKind,
  recording: Recording = "now",
): Promise<void> {
  try {
    await callBackground("generator.shown", {
      value,
      kind,
      settle: recording === "whenSettled",
    })
  } catch (error) {
    if (!isUnsupportedRequest(error)) throw error
  }
}

/** Saved choices, with the defaults for parts saved before they existed. */
function withDefaults(saved: GeneratorChoices | null): GeneratorChoices {
  return {
    ...defaultGeneratorChoices,
    ...saved,
    passphrase: { ...defaultGeneratorChoices.passphrase, ...saved?.passphrase },
    username: { ...defaultGeneratorChoices.username, ...saved?.username },
  }
}

/**
 * The values last for the browser session. Reopen a password only for the same
 * host and options, including when the user changed a rule from Settings.
 */
export function useGeneratorState() {
  const profile = usePasswordProfile()
  const passwordOptions = profile?.options
  const limits = profile?.limits ?? null
  const host = profile?.host ?? null
  const builtIn = !!limits
  const [choices, setChoices] = useState<GeneratorChoices | null>(null)
  const [values, setValues] = useState<ShownValues>({})
  const latestValues = useRef(values)
  const aliasRequest = useRef(0)
  const [words, setWords] = useState<string[] | null>(null)
  const { busy: generatingAlias, run: runAliasRequest } = useAction()

  useEffect(() => {
    void Promise.all([
      generatorChoicesItem.getValue(),
      generatedItem.getValue(),
    ]).then(([savedChoices, savedValues]) => {
      setChoices(withDefaults(savedChoices))
      latestValues.current = savedValues ?? {}
      setValues(latestValues.current)
    })
    return () => {
      aliasRequest.current += 1
    }
  }, [])

  // Settings can change while the standalone generator stays open. Keep
  // its active tab and password, but never reuse another service's alias.
  useEffect(() => {
    if (!isPoppedOut || !choices) return
    return generatorChoicesItem.watch((saved) => {
      const { username, registrationType, registrationService, hiddenAliases } =
        withDefaults(saved)
      const previous = choices.username
      if (
        username.type === previous.type &&
        username.forwardingService === previous.forwardingService &&
        username.email === previous.email &&
        username.domain === previous.domain
      ) {
        setChoices(
          (current) =>
            current && {
              ...current,
              registrationType,
              registrationService,
              hiddenAliases,
            },
        )
        return
      }
      aliasRequest.current++
      const { username: _oldAlias, ...rest } = latestValues.current
      latestValues.current = rest
      setValues(rest)
      setChoices({
        ...choices,
        username,
        registrationType,
        registrationService,
        hiddenAliases,
      })
    })
  }, [choices])

  const kind = choices?.kind ?? "password"
  const needsWords = kind !== "password"
  useEffect(() => {
    if (words) return
    const load = () => void loadWords().then(setWords)
    if (needsWords) return load()
    // Ready by the time a passphrase is asked for, without delaying the password shown first.
    const idle = requestIdleCallback(load)
    return () => cancelIdleCallback(idle)
  }, [needsWords, words])

  const show = useCallback(
    (
      which: GeneratorKind,
      value: string | null,
      recording: Recording | "alreadyRecorded",
    ) => {
      // An alias may arrive after a new password or passphrase has been generated.
      const next = { ...latestValues.current }
      if (value === null) delete next[which]
      else next[which] = value
      if (which === "password" && passwordOptions)
        next.passwordContext = { host, options: passwordOptions, builtIn }
      latestValues.current = next
      setValues(next)
      void generatedItem.setValue(next)
      if (value !== null && recording !== "alreadyRecorded")
        void recordShown(value, which, recording).catch(notifyError)
    },
    [host, passwordOptions, builtIn],
  )

  /** A new value for a kind, or null while the word list loads or a username needs more input. */
  const generate = useCallback(
    (
      which: GeneratorKind,
      options: GeneratorOptions,
      current: GeneratorChoices,
    ): string | null => {
      if (which === "password")
        return needsSymbols(options) ? null : generatePassword(options, limits)
      if (!words) return null
      return which === "passphrase"
        ? generatePassphrase(current.passphrase, words)
        : generateUsername(current.username, words)
    },
    [words, limits],
  )

  const context = values.passwordContext
  const stale =
    kind === "password" &&
    (!context ||
      context.host !== host ||
      context.builtIn !== builtIn ||
      !passwordOptions ||
      !samePasswordOptions(context.options, passwordOptions))
  const shown = stale ? undefined : values[kind]
  const editing = !!profile?.dirty
  useLayoutEffect(() => {
    if (!passwordOptions || !choices || shown !== undefined) return
    const value = generate(kind, passwordOptions, choices)
    if (value !== null)
      show(
        kind,
        value,
        editing || (kind === "password" && context?.host === host)
          ? "whenSettled"
          : "now",
      )
  }, [
    passwordOptions,
    choices,
    shown,
    kind,
    generate,
    show,
    editing,
    context,
    host,
  ])

  if (!profile || !passwordOptions || !choices) return null

  const updateChoices = (next: GeneratorChoices, regenerate: boolean) => {
    setChoices(next)
    void generatorChoicesItem.setValue(next)
    if (regenerate)
      show(next.kind, generate(next.kind, passwordOptions, next), "whenSettled")
  }

  /** Asks the forwarding service for a new alias; a press while one is asked for does nothing. */
  const generateForwardedAlias = () =>
    runAliasRequest(async () => {
      const request = aliasRequest.current
      const { alias } = await callBackground("generator.forwardedEmail", {
        service: choices.username.forwardingService,
      })
      if (request === aliasRequest.current)
        show("username", alias, "alreadyRecorded")
    })

  return {
    kind,
    value: shown ?? null,
    profile,
    passwordOptions,
    choices,
    generatingAlias,
    generateForwardedAlias,
    regenerate: () => {
      if (kind === "username" && choices.username.type === "forwarded") {
        void generateForwardedAlias()
        return
      }
      show(kind, generate(kind, passwordOptions, choices), "now")
    },
    chooseKind: (next: GeneratorKind) =>
      updateChoices({ ...choices, kind: next }, false),
    updatePasswordOptions: profile.change,
    updatePassphrase: (patch: Partial<PassphraseOptions>) =>
      updateChoices(
        { ...choices, passphrase: { ...choices.passphrase, ...patch } },
        true,
      ),
    updateUsername: (patch: Partial<UsernameOptions>) => {
      const nextUsername = { ...choices.username, ...patch }
      // Local generation returns null for forwarding. Only an explicit request creates an alias.
      aliasRequest.current += 1
      updateChoices(
        {
          ...choices,
          registrationType:
            choices.registrationType ??
            (choices.username.type === "word"
              ? undefined
              : choices.username.type),
          registrationService:
            choices.registrationService ?? choices.username.forwardingService,
          username: nextUsername,
        },
        true,
      )
    },
  }
}
