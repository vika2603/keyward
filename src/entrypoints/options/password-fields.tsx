import { RefreshCwIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { PasswordOptionsForm } from "@/components/keyward/password-options"
import { Button } from "@/components/ui/button"
import {
  type GeneratorOptions,
  generatePassword,
  keptPasswordOptions,
  needsSymbols,
  type PasswordLimits,
  passwordLength,
} from "@/lib/generator"
import { t } from "@/lib/i18n"

export function PasswordFields({
  scope,
  options,
  limits,
  onChange,
}: {
  scope: "general" | "site"
  limits: PasswordLimits | null
  options: GeneratorOptions
  onChange: (options: GeneratorOptions) => void
}) {
  const [revision, setRevision] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: regenerate on request even without edits.
  const sample = useMemo(
    () => (needsSymbols(options) ? null : generatePassword(options, limits)),
    [options, limits, revision],
  )
  return (
    <div className="pb-2">
      <div className="flex items-center gap-3 border-b py-2">
        <span className="min-w-0 flex-1 break-all font-mono text-sm">
          {sample}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("options.sites.generator.another")}
          disabled={!sample}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <PasswordOptionsForm
        options={options}
        onChange={(patch) => {
          const changed = { ...options, ...patch }
          const next =
            scope === "general" ? changed : keptPasswordOptions(changed)
          onChange({ ...next, length: passwordLength(next) })
        }}
      />
    </div>
  )
}
