import { ChevronRightIcon, RotateCcwIcon } from "lucide-react"
import { useState } from "react"
import { matchNames } from "@/components/keyward/match-names"
import { PasswordOptionsForm } from "@/components/keyward/password-options"
import { Button, buttonVariants } from "@/components/ui/button"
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
  needsSymbols,
  passwordLength,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import type { Settings } from "@/lib/settings"
import { nameOf, useDialogOpening } from "./parts"
import { itemName, type VaultNames, valueChip } from "./site-rule-names"

function DefaultShortcut({
  label,
  value,
  ...action
}: { label: string; value: string } & (
  | { href: string }
  | { onClick: () => void }
)) {
  const control = {
    className: buttonVariants({
      variant: "ghost",
      className: "max-w-[60%] px-2 text-muted-foreground",
    }),
    "aria-label": `${label} ${value}`,
    title: value,
  }
  const content = (
    <>
      <span className="truncate">{value}</span>
      <ChevronRightIcon />
    </>
  )
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 py-1 text-sm">
      <span>{label}</span>
      {"href" in action ? (
        <a {...control} href={action.href}>
          {content}
        </a>
      ) : (
        <button {...control} type="button" onClick={action.onClick}>
          {content}
        </button>
      )}
    </div>
  )
}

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
            <DefaultShortcut
              label={t("options.fill.title")}
              value={valueChip(settings, "menuTrigger", vaultNames) ?? ""}
              href="#fill"
            />
            {vaultNames.size > 0 && (
              <DefaultShortcut
                label={t("options.vaults.saveTarget.name")}
                value={target || t("options.sites.value.generalDefault")}
                href="#vaults?section=save"
              />
            )}
            <DefaultShortcut
              label={t("options.sites.defaultMatch.name")}
              value={nameOf(matchNames(), settings.defaultMatch)}
              onClick={() => {
                onClose()
                onMatching()
              }}
            />
          </div>
        </div>
        <DialogFooter className="m-0 shrink-0 flex-row justify-end bg-popover px-5 py-3">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("options.sites.dialog.cancel")}
          </Button>
          <Button
            disabled={busy || !dirty || needsSymbols(password)}
            onClick={() => void save()}
          >
            {t("options.sites.dialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
