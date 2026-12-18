import { useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { notify, notifyError } from "@/components/keyward/notify"
import { useAction } from "@/hooks/use-action"
import {
  type GeneratorOptions,
  generatorOptionsItem,
  keptPasswordOptions,
  passwordLength,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import {
  type PasswordProfile,
  passwordProfileFor,
} from "@/lib/password-profile"
import { updateSettings } from "@/lib/settings"
import { siteEntryKind, withSiteEntries } from "@/lib/site-rules"
import { isPoppedOut } from "../pop-out"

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

/** Web pages get an explicit save choice. A standalone generator still remembers edits immediately. */
export function usePasswordProfile() {
  const [state, setState] = useState<ProfileState | null>(null)
  const { busy, run } = useAction()

  useEffect(() => {
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void activeProfile().then((profile) => {
        if (generation !== request) return
        setState((previous) => {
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
  }, [])

  if (!state) return null
  const { saved, draft } = state
  const { host, source, defaults } = saved
  const options = draft ?? saved.options
  const limits = draft ? null : saved.limits

  const change = (patch: Partial<GeneratorOptions>) => {
    const changed = { ...options, ...patch }
    const next = { ...changed, length: passwordLength(changed) }
    if (!host) {
      setState({ saved: { ...saved, defaults: next, options: next } })
      void generatorOptionsItem.setValue(next).catch(notifyError)
      return
    }
    const kept = keptPasswordOptions(next)
    setState({
      saved,
      draft: samePasswordOptions(kept, saved.options) ? undefined : kept,
    })
  }

  const save = (target: "site" | "default") =>
    run(async () => {
      if (!host) return
      const generator = keptPasswordOptions(options)
      if (target === "site") {
        // Merge into the exact host. Never edit a shared rule or its other sites.
        await updateSettings(({ sites }) => ({
          sites: withSiteEntries(sites, null, [
            { site: host, rules: [], behavior: { generator } },
          ]),
        }))
      } else {
        await generatorOptionsItem.setValue(generator)
      }
      const next = await popupProfile(host)
      setState((current) =>
        current?.saved.host === host ? { saved: next } : current,
      )
      notify(
        t(
          target === "site"
            ? "popup.generator.savedSite"
            : "popup.generator.savedDefault",
          { host },
        ),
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
    reset: () => setState({ saved }),
  }
}
