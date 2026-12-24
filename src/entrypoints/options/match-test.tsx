import { useState } from "react"
import { matchNames } from "@/components/keyward/match-names"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { t } from "@/lib/i18n"
import { uriMatches } from "@/lib/matching"
import { MatchType, type Settings, siteSettingsFor } from "@/lib/settings"
import { isValidRegex, normalizeSiteInput } from "@/lib/site"
import { Card, nameOf, Section } from "./parts"

function checkMatch(settings: Settings, saved: string, address: string) {
  const page = normalizeSiteInput(address)
  if (!page) return t("options.sites.lookup.invalid")
  const { defaultMatch } = siteSettingsFor(settings, page.hostname)
  if (defaultMatch === MatchType.RegularExpression && !isValidRegex(saved))
    return t("options.sites.ruleDialog.invalidRegex")
  const matched = uriMatches(saved, null, page, {
    defaultMatch,
    equivalentDomains: settings.equivalentDomains,
  })
  return t(matched ? "options.sites.matches" : "options.sites.misses", {
    method: nameOf(matchNames(), defaultMatch),
  })
}

/** Run only on submit. The saved address can be a regular expression. */
export function MatchTest({ settings }: { settings: Settings }) {
  const [result, setResult] = useState<{
    settings: Settings
    message: string
  } | null>(null)
  return (
    <Section title={t("options.sites.testTitle")}>
      <Card className="flex flex-col gap-3 p-5 text-sm">
        <form
          className="flex flex-wrap items-end gap-3"
          onChange={() => setResult(null)}
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            setResult({
              settings,
              message: checkMatch(
                settings,
                String(data.get("saved")).trim(),
                String(data.get("page")),
              ),
            })
          }}
        >
          <label className="flex min-w-0 flex-1 basis-44 flex-col gap-2">
            {t("options.sites.savedAddress")}
            <Input
              required
              name="saved"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://example.com"
            />
          </label>
          <label className="flex min-w-0 flex-1 basis-44 flex-col gap-2">
            {t("options.sites.pageAddress")}
            <Input
              required
              name="page"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://login.example.com"
            />
          </label>
          <Button type="submit">{t("options.sites.test")}</Button>
        </form>
        <output className="empty:hidden">
          {result?.settings === settings ? result.message : null}
        </output>
      </Card>
    </Section>
  )
}
