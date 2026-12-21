import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAction } from "@/hooks/use-action"
import {
  type GeneratorOptions,
  needsSymbols,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import { type Settings, updateSettings } from "@/lib/settings"
import type { SiteBehavior } from "@/lib/site-rules"
import { BehaviorEditor } from "./behavior-editor"
import { useDialogOpening } from "./parts"
import type { VaultNames } from "./site-rule-names"

/** The fallback is a view of existing preferences, never a wildcard or a second saved rule. */
export function defaultBehavior(
  settings: Settings,
  generator: GeneratorOptions,
): SiteBehavior {
  const {
    defaultEnabled,
    defaultVaults,
    defaultMatch,
    defaultSaveTarget,
    menuTrigger,
    autoSubmit,
    crossSiteFrames,
    httpAuth,
    takeOverPasskeys,
    askSave,
    askUpdate,
  } = settings
  return {
    generator,
    enabled: defaultEnabled,
    menuTrigger,
    autoSubmit,
    crossSiteFrames,
    httpAuth,
    takeOverPasskeys,
    askSave,
    askUpdate,
    match: defaultMatch,
    vaults: defaultVaults ?? undefined,
    saveTargets: defaultSaveTarget ? [defaultSaveTarget] : undefined,
  }
}

function preferences(behavior: SiteBehavior) {
  const {
    enabled,
    match,
    vaults,
    saveTargets,
    generator: _generator,
    ...common
  } = behavior
  return {
    ...common,
    defaultEnabled: enabled,
    defaultMatch: match,
    defaultVaults: vaults ?? null,
    defaultSaveTarget: saveTargets?.[0] ?? null,
  }
}

export function DefaultRuleDialog({
  editing,
  settings,
  vaults,
  vaultNames,
  onClose,
}: {
  editing: SiteBehavior | null
  settings: Settings
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  onClose: () => void
}) {
  const { busy, run } = useAction()
  const [draft, setDraft] = useState<SiteBehavior>({})
  const opened = useDialogOpening(editing, setDraft)
  if (!opened?.generator || !draft.generator) return null

  // Patch only edited values so another open settings page cannot lose unrelated changes.
  const before = preferences(opened)
  const patch: Partial<Settings> = Object.fromEntries(
    Object.entries(preferences(draft)).filter(([key, value]) => {
      const previous = before[key as keyof typeof before]
      if (Array.isArray(value) && Array.isArray(previous))
        return (
          value.length !== previous.length ||
          value.some((id, index) => id !== previous[index])
        )
      return value !== previous
    }),
  )
  const generator = samePasswordOptions(draft.generator, opened.generator)
    ? undefined
    : draft.generator
  const canSave =
    !busy &&
    !needsSymbols(draft.generator) &&
    (!!generator || Object.keys(patch).length > 0)
  const save = () =>
    run(async () => {
      await updateSettings(patch, generator)
      onClose()
    })
  return (
    <Dialog
      open={!!editing}
      onOpenChange={(open) => !open && !busy && onClose()}
    >
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle>{t("options.sites.lookup.general")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("options.sites.defaults.description")}
          </DialogDescription>
        </DialogHeader>
        <div inert={busy} className="min-h-0 overflow-y-auto px-5 py-3">
          <BehaviorEditor
            defaults
            settings={settings}
            behavior={draft}
            onChange={setDraft}
            vaultNames={vaultNames}
            vaults={vaults}
          />
        </div>
        <DialogFooter className="m-0 shrink-0 flex-row justify-end bg-popover px-5 py-3">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("options.sites.dialog.cancel")}
          </Button>
          <Button disabled={!canSave} onClick={() => void save()}>
            {t("options.sites.dialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
