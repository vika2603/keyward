import { ExternalLinkIcon } from "lucide-react"
import { type ChangeEvent, useEffect, useRef, useState } from "react"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { useSettings } from "@/hooks/use-settings"
import { getGeneratorOptions } from "@/lib/generator"
import { t } from "@/lib/i18n"
import { fieldRules } from "@/lib/saved-fields"
import {
  type ExportedSettings,
  getSettings,
  importedSettings,
  settingsFile,
  updateSettings,
} from "@/lib/settings"
import {
  Card,
  Option,
  PageHeader,
  Section,
  Segmented,
  SwitchOption,
} from "./parts"

function commandNames(): [string, string][] {
  return [
    ["_execute_action", t("options.keys.command.openPopup")],
    ["fill-first", t("options.keys.command.fillFirst")],
    ["open-generator", t("options.keys.command.openGenerator")],
    ["lock-all", t("options.keys.command.lockAll")],
    ["focus-save-prompt", t("options.keys.command.focusSavePrompt")],
  ]
}

/** macOS reports modifiers as symbols; they are shown by name, as on other systems. */
const MODIFIER_NAMES: Record<string, string> = {
  "⌃": "Ctrl",
  "⇧": "Shift",
  "⌥": "Option",
  "⌘": "Command",
}

/** Splits a shortcut such as "Ctrl+Shift+U" or "⌃⇧U" into its keys. */
function keysOf(shortcut: string): string[] {
  if (shortcut.includes("+")) return shortcut.split("+")
  return [...shortcut].map((key) => MODIFIER_NAMES[key] ?? key)
}

export function KeysPage() {
  const [settings, update] = useSettings()
  const [commands, setCommands] = useState<Browser.commands.Command[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const [askingToImport, setAskingToImport] = useState(false)
  /** The settings file the confirmation asks about; kept while it fades out. */
  const [pendingImport, setPendingImport] = useState<{
    fileName: string
    settings: Partial<ExportedSettings>
  } | null>(null)

  useEffect(() => {
    // Chrome edits shortcuts in another tab and sends no command-change event here.
    const refresh = () =>
      void browser.commands.getAll().then(setCommands, notifyError)
    refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [])

  if (!settings) return null

  const exportSettings = async () => {
    const data = settingsFile(
      await getSettings(),
      await getGeneratorOptions(),
      await fieldRules.getValue(),
    )
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    )
    const link = document.createElement("a")
    link.href = url
    link.download = "keyward-settings.json"
    link.click()
    URL.revokeObjectURL(url)
  }

  /** Reads a picked settings file and asks before it replaces the current settings. */
  const chooseImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    let imported: Partial<ExportedSettings> | null = null
    try {
      imported = importedSettings(JSON.parse(await file.text()))
    } catch {
      imported = null
    }
    if (!imported) {
      notify(t("options.keys.import.failed"), "error")
      return
    }
    setPendingImport({ fileName: file.name, settings: imported })
    setAskingToImport(true)
  }

  const importSettings = async () => {
    if (!pendingImport) return
    try {
      const { generatorOptions, fieldRoles, ...preferences } =
        pendingImport.settings
      await updateSettings(preferences, generatorOptions, fieldRoles)
      notify(t("options.keys.import.done"), "success")
    } catch (error) {
      notifyError(error)
    }
  }

  return (
    <>
      <PageHeader title={t("options.keys.title")} />
      <Section
        title={t("options.keys.shortcuts.title")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void browser.tabs.create({ url: "chrome://extensions/shortcuts" })
            }
          >
            <ExternalLinkIcon />
            {t("options.keys.shortcuts.change")}
          </Button>
        }
      >
        <Card>
          {commandNames().map(([name, title]) => {
            const shortcut = commands.find(
              (command) => command.name === name,
            )?.shortcut
            return (
              <Option key={name} name={title}>
                {shortcut ? (
                  <KbdGroup>
                    {keysOf(shortcut).map((key, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: keys of one shortcut keep their order.
                      <Kbd key={index} className="text-foreground/70">
                        {key}
                      </Kbd>
                    ))}
                  </KbdGroup>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {t("options.keys.shortcuts.notSet")}
                  </span>
                )}
              </Option>
            )
          })}
        </Card>
      </Section>
      <Section title={t("options.keys.appearance.title")}>
        <Card>
          <Option name={t("options.keys.theme.name")}>
            <Segmented
              label={t("options.keys.theme.name")}
              value={settings.theme}
              options={[
                ["system", t("options.keys.theme.system")],
                ["light", t("options.keys.theme.light")],
                ["dark", t("options.keys.theme.dark")],
              ]}
              onChange={(theme) => update({ theme })}
            />
          </Option>
          <Option name={t("options.keys.density.name")}>
            <Segmented
              label={t("options.keys.density.name")}
              value={settings.density}
              options={[
                ["standard", t("options.keys.density.standard")],
                ["compact", t("options.keys.density.compact")],
              ]}
              onChange={(density) => update({ density })}
            />
          </Option>
          <SwitchOption
            name={t("options.keys.loginCountBadge.name")}
            checked={settings.loginCountBadge}
            onCheckedChange={(checked) => update({ loginCountBadge: checked })}
          />
          <Option name={t("options.keys.language.name")}>
            <Segmented
              label={t("options.keys.language.name")}
              value={settings.language}
              options={[
                ["system", t("options.keys.language.system")],
                ["zh-CN", t("options.keys.language.zhCN")],
                ["en", t("options.keys.language.en")],
              ]}
              onChange={(language) => update({ language })}
            />
          </Option>
        </Card>
      </Section>
      <Section title={t("options.keys.file.title")}>
        <Card>
          <Option
            name={t("options.keys.export.name")}
            description={t("options.keys.export.description")}
          >
            <Button
              variant="outline"
              onClick={() => void exportSettings().catch(notifyError)}
            >
              {t("options.keys.export.button")}
            </Button>
          </Option>
          <Option
            name={t("options.keys.import.name")}
            description={t("options.keys.import.description")}
          >
            <Button
              variant="outline"
              onClick={() => fileInput.current?.click()}
            >
              {t("options.keys.import.button")}
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => void chooseImport(event)}
            />
          </Option>
        </Card>
      </Section>
      <ConfirmDialog
        open={askingToImport}
        title={t("options.keys.import.confirmTitle", {
          file: pendingImport?.fileName ?? "",
        })}
        description={
          t("options.keys.import.description") +
          (pendingImport?.settings.fieldRoles
            ? " " +
              t("options.sites.replaceFields", {
                count: pendingImport.settings.fieldRoles.length,
              })
            : "")
        }
        confirmLabel={t("options.keys.import.confirm")}
        onClose={() => setAskingToImport(false)}
        onConfirm={() => void importSettings()}
      />
    </>
  )
}
