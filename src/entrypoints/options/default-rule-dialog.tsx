import { ChevronRightIcon, RotateCcwIcon } from "lucide-react"
import { useState } from "react"
import { matchNames } from "@/components/keyward/match-names"
import { PasswordOptionsForm } from "@/components/keyward/password-options"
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
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
  passwordLength,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import type { Settings } from "@/lib/settings"
import { nameOf, useDialogOpening } from "./parts"
import { itemName, type VaultNames, valueChip } from "./site-rule-names"

/** The other defaults link to their existing editors. Only password generation is edited here. */
export function DefaultRuleDialog({
  editing,
  settings,
  vaultNames,
  onMatching,
  onClose,
}: {
  editing: GeneratorOptions | null
  settings: Settings
  vaultNames: VaultNames
  onMatching: () => void
  onClose: () => void
}) {
  const { busy, run } = useAction()
  const [password, setPassword] = useState(defaultGeneratorOptions)
  const opened = useDialogOpening(editing, setPassword)
  if (!opened) return null
  const dirty = !samePasswordOptions(password, opened)
  const save = () =>
    run(async () => {
      await generatorOptionsItem.setValue(password)
      onClose()
    })
  const link =
    "flex w-full items-center gap-2 py-2.5 text-left text-sm hover:text-brand-ink focus-visible:rounded-md"
  const target =
    settings.defaultSaveTarget && vaultNames.get(settings.defaultSaveTarget)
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
        <div className="min-h-0 overflow-y-auto px-5">
          <div className="flex items-center justify-between gap-2 pt-3">
            <h3 className="text-sm font-medium">{itemName("generator")}</h3>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={
                busy || samePasswordOptions(password, defaultGeneratorOptions)
              }
              onClick={() => setPassword(defaultGeneratorOptions)}
            >
              <RotateCcwIcon />
              {t("options.sites.defaults.resetPassword")}
            </Button>
          </div>
          <fieldset disabled={busy} className="-mx-2 min-w-0">
            <PasswordOptionsForm
              options={password}
              onChange={(patch) => {
                const next = { ...password, ...patch }
                setPassword({ ...next, length: passwordLength(next) })
              }}
            />
          </fieldset>
          <div
            inert={dirty || busy}
            className="divide-y border-t pb-1 inert:opacity-50"
          >
            <a className={link} href="#fill">
              {t("options.fill.title")}
              <span className="ml-auto text-muted-foreground">
                {valueChip(settings, "menuTrigger", vaultNames)}
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </a>
            {vaultNames.size > 0 && (
              <a className={link} href="#vaults?section=save">
                <span className="shrink-0">
                  {t("options.vaults.saveTarget.name")}
                </span>
                <span className="ml-auto truncate text-muted-foreground">
                  {target || t("options.sites.value.generalDefault")}
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </a>
            )}
            <button
              type="button"
              className={link}
              onClick={() => {
                onClose()
                onMatching()
              }}
            >
              {t("options.sites.defaultMatch.name")}
              <span className="ml-auto text-muted-foreground">
                {nameOf(matchNames(), settings.defaultMatch)}
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </button>
          </div>
        </div>
        <DialogFooter className="m-0 shrink-0 flex-row justify-end bg-popover px-5 py-3">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("options.sites.dialog.cancel")}
          </Button>
          <Button disabled={busy || !dirty} onClick={() => void save()}>
            {t("options.sites.dialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
