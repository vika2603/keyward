import {
  createContext,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from "react"
import { callBackground } from "@/background/api"
import { notify, notifyError } from "@/components/keyward/notify"
import { useAction } from "@/hooks/use-action"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
  keptPasswordOptions,
  needsSymbols,
  passwordLength,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import {
  type PasswordProfile,
  passwordProfileFor,
} from "@/lib/password-profile"
import { updateSettings } from "@/lib/settings"
import {
  inheritGenerator,
  siteEntryKind,
  withSiteEntries,
} from "@/lib/site-rules"
import { isPoppedOut } from "../pop-out"

/** Only the options, never a generated secret. Keep a preview across history and window changes. */
export interface GeneratorPreview {
  host: string | null
  base: GeneratorOptions
  draft: GeneratorOptions
}
export const PreviewContext =
  createContext<RefObject<GeneratorPreview | null> | null>(null)

type ProfileState = { saved: PasswordProfile; draft?: GeneratorOptions }

/** Show the effective length before an edit, without changing the global default. */
async function popupProfile(host: string | null) {
  const profile = await passwordProfileFor(host)
  const { options, limits } = profile
  if (!limits) return profile
  return {
    ...profile,
    options: { ...options, length: passwordLength(options, limits) },
  }
}

async function activeProfile() {
  const host = (
    await callBackground("generator.host", null).catch(() => null)
  )?.replace(/\.$/, "")
  return popupProfile(host && siteEntryKind(host) === "host" ? host : null)
}

/** Edits are previews even when the active tab has no usable host. */
export function usePasswordProfile() {
  const [state, setState] = useState<ProfileState | null>(null)
  const { busy, run } = useAction()
  const preview = useContext(PreviewContext)
  useLayoutEffect(() => {
    if (!preview || !state) return
    const { saved, draft } = state
    preview.current = draft
      ? { host: saved.host, base: saved.options, draft }
      : null
  }, [preview, state])

  useEffect(() => {
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void activeProfile().then((profile) => {
        if (generation !== request) return
        const pending = preview?.current
        setState((previous) => {
          if (
            !previous &&
            pending &&
            pending.host === profile.host &&
            samePasswordOptions(pending.base, profile.options)
          )
            return { saved: profile, draft: pending.draft }
          if (
            previous?.saved.host === profile.host &&
            samePasswordOptions(previous.saved.options, profile.options)
          )
            return { ...previous, saved: profile }
          return { saved: profile }
        })
      }, notifyError)
    }
    refresh()
    // An independent generator window can outlive the page it was opened for.
    if (isPoppedOut) window.addEventListener("focus", refresh)
    return () => {
      generation++
      window.removeEventListener("focus", refresh)
    }
  }, [preview])

  if (!state) return null
  const { saved, draft } = state
  const { host, source, defaults } = saved
  const options = draft ?? saved.options
  const limits = draft ? null : saved.limits

  const change = (patch: Partial<GeneratorOptions>) => {
    const changed = { ...options, ...patch }
    const next = { ...changed, length: passwordLength(changed) }
    const kept = host ? keptPasswordOptions(next) : next
    setState({
      saved,
      draft: samePasswordOptions(kept, saved.options) ? undefined : kept,
    })
  }

  const save = (target: "site" | "default" | "inherit") =>
    run(async () => {
      if (needsSymbols(options)) return
      if (target === "inherit") {
        if (!host || source?.site !== host || source.rule) return
        await updateSettings(({ sites }) => ({
          sites: inheritGenerator(sites, host),
        }))
      } else if (target === "site") {
        if (!host) return
        const generator = keptPasswordOptions(options)
        // Merge into the exact host. Never edit a shared rule or its other sites.
        await updateSettings(({ sites }) => ({
          sites: withSiteEntries(sites, null, [
            { site: host, rules: [], behavior: { generator } },
          ]),
        }))
      } else {
        await generatorOptionsItem.setValue(options)
      }
      const next = await popupProfile(host)
      setState((current) =>
        current?.saved.host === host ? { saved: next } : current,
      )
      const message =
        target === "inherit"
          ? "popup.generator.inherited"
          : "popup.generator.savedSite"
      notify(
        host && target !== "default"
          ? t(message, { host })
          : t("popup.generator.savedDefault"),
        "success",
      )
    })

  return {
    host,
    source,
    options,
    limits,
    busy,
    change,
    save,
    dirty: !!draft,
    builtIn: !!saved.limits,
    canUseDefaults: !samePasswordOptions(options, defaults),
    useDefaults: () => change(defaults),
    canTryOriginal:
      !source &&
      !samePasswordOptions(defaults, defaultGeneratorOptions) &&
      !samePasswordOptions(options, defaultGeneratorOptions),
    tryOriginal: () => change(defaultGeneratorOptions),
    reset: () => setState({ saved }),
  }
}
