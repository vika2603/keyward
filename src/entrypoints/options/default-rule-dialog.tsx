import { RotateCcwIcon } from "lucide-react"
import { useId, useState } from "react"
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
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAction } from "@/hooks/use-action"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
  passwordLength,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import { type Settings, updateSettings } from "@/lib/settings"
import { ChoiceSelect, useDialogOpening } from "./parts"
import { itemName, menuTriggerNames, type VaultNames } from "./site-rule-names"

const switches = [
  "autoSubmit",
  "crossSiteFrames",
  "httpAuth",
  "takeOverPasskeys",
  "askSave",
  "askUpdate",
] as const

type Defaults = Pick<
  Settings,
  | (typeof switches)[number]
  | "menuTrigger"
  | "defaultMatch"
  | "defaultSaveTarget"
>

export interface DefaultRule {
  settings: Defaults
  password: GeneratorOptions
}

/** Edit the existing defaults without adding a catch-all site or modifying any exceptions. */
export function DefaultRuleDialog({
  editing,
  vaultNames,
  onClose,
}: {
  editing: DefaultRule | null
  vaultNames: VaultNames
  onClose: () => void
}) {
  const id = useId()
  const { busy, run } = useAction()
  const [changes, setChanges] = useState<Partial<Defaults>>({})
  const [password, setPassword] = useState(defaultGeneratorOptions)
  const opened = useDialogOpening(editing, (initial) => {
    setChanges({})
    setPassword(initial.password)
  })
  if (!opened) return null
  const settings = { ...opened.settings, ...changes }
  const change = (patch: Partial<Defaults>) =>
    setChanges({ ...changes, ...patch })
  const passwordChanged = !samePasswordOptions(password, opened.password)
  const editedSettings = Object.fromEntries(
    Object.entries(changes).filter(
      ([key, value]) => value !== opened.settings[key as keyof Defaults],
    ),
  )
  const settingsChanged = Object.keys(editedSettings).length > 0
  const save = () =>
    run(async () => {
      if (settingsChanged)
        await updateSettings(
          editedSettings,
          passwordChanged ? password : undefined,
        )
      else if (passwordChanged) await generatorOptionsItem.setValue(password)
      onClose()
    })

  return (
    <Dialog
      open={!!editing}
      onOpenChange={(open) => !open && !busy && onClose()}
    >
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-3 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-5 pt-5 pr-12">
          <DialogTitle>{t("options.sites.lookup.general")}</DialogTitle>
          <DialogDescription>
            {t("options.sites.defaults.description")}
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="password" className="h-96 min-h-0 gap-2">
          <TabsList
            className="mx-5 w-auto shrink-0"
            aria-label={t("options.sites.lookup.general")}
          >
            <TabsTrigger value="password">{itemName("generator")}</TabsTrigger>
            <TabsTrigger value="fill">{t("options.fill.title")}</TabsTrigger>
          </TabsList>
          <TabsContent
            value="password"
            className="min-h-0 overflow-y-auto px-3"
          >
            <fieldset disabled={busy} className="min-w-0">
              <PasswordOptionsForm
                options={password}
                onChange={(patch) => {
                  const next = { ...password, ...patch }
                  setPassword({ ...next, length: passwordLength(next) })
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                disabled={samePasswordOptions(
                  password,
                  defaultGeneratorOptions,
                )}
                onClick={() => setPassword(defaultGeneratorOptions)}
              >
                <RotateCcwIcon />
                {t("options.sites.defaults.resetPassword")}
              </Button>
            </fieldset>
          </TabsContent>
          <TabsContent value="fill" className="min-h-0 overflow-y-auto px-5">
            <fieldset
              disabled={busy}
              className="min-w-0 divide-y text-sm [&>label]:flex [&>label]:min-h-9 [&>label]:items-center [&>label]:justify-between [&>label]:gap-3 [&>label]:py-1"
            >
              <label htmlFor={`${id}-menuTrigger`}>
                {itemName("menuTrigger")}
                <ChoiceSelect
                  id={`${id}-menuTrigger`}
                  label={itemName("menuTrigger")}
                  names={menuTriggerNames()}
                  value={settings.menuTrigger}
                  onChange={(menuTrigger) => change({ menuTrigger })}
                />
              </label>
              {switches.map((key) => (
                <label
                  key={key}
                  htmlFor={`${id}-${key}`}
                  className="cursor-pointer"
                >
                  {t(`options.fill.${key}.name`)}
                  <Switch
                    id={`${id}-${key}`}
                    aria-label={t(`options.fill.${key}.name`)}
                    checked={settings[key]}
                    onCheckedChange={(value) => change({ [key]: value })}
                  />
                </label>
              ))}
              {vaultNames.size > 0 && (
                <label htmlFor={`${id}-saveTargets`}>
                  {t("options.vaults.saveTarget.name")}
                  <ChoiceSelect
                    id={`${id}-saveTargets`}
                    className="max-w-[55%]"
                    label={t("options.vaults.saveTarget.name")}
                    names={[
                      ["", t("options.sites.value.generalDefault")],
                      ...vaultNames,
                    ]}
                    value={
                      settings.defaultSaveTarget &&
                      vaultNames.has(settings.defaultSaveTarget)
                        ? settings.defaultSaveTarget
                        : ""
                    }
                    onChange={(target) =>
                      change({ defaultSaveTarget: target || null })
                    }
                  />
                </label>
              )}
              <label htmlFor={`${id}-match`}>
                {itemName("match")}
                <ChoiceSelect
                  id={`${id}-match`}
                  label={itemName("match")}
                  names={matchNames()}
                  value={settings.defaultMatch}
                  onChange={(defaultMatch) => change({ defaultMatch })}
                />
              </label>
            </fieldset>
          </TabsContent>
        </Tabs>
        <DialogFooter className="m-0 shrink-0 flex-row justify-end bg-popover px-5 py-3">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("options.sites.dialog.cancel")}
          </Button>
          <Button
            disabled={busy || (!passwordChanged && !settingsChanged)}
            onClick={() => void save()}
          >
            {t("options.sites.dialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
