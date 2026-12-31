import type { LucideIcon } from "lucide-react"
import * as Icons from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import * as Collapsible from "@/components/ui/collapsible"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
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
import { cn } from "@/lib/utils"
import { downloadJson } from "./download-file"
import { JsonFileInput } from "./json-file-input"
import { currentHash } from "./navigation"
import { Option } from "./parts"

/** A little longer than a folded section takes to unfold. */
const UNFOLD_MS = 300

export function SettingsTools() {
  return (
    <div className="border-y">
      <ToolRow
        title={t("options.keys.shortcuts.title")}
        icon={Icons.Keyboard}
        initiallyOpen={currentHash() === "keys"}
      >
        <Shortcuts />
      </ToolRow>
      <ToolRow title={t("options.keys.file.title")} icon={Icons.FileJson}>
        <SettingsFile />
      </ToolRow>
    </div>
  )
}

function ToolRow({
  title,
  icon: Icon,
  initiallyOpen = false,
  children,
}: {
  title: string
  icon: LucideIcon
  initiallyOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(initiallyOpen)
  const row = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (initiallyOpen) trigger.current?.focus({ preventScroll: true })
  }, [initiallyOpen])
  useEffect(() => {
    // The last row can unfold below the viewport, so the page follows its lower edge.
    const element = row.current
    if (!open || !element) return
    const follow = new ResizeObserver(() =>
      element.scrollIntoView({ block: "nearest" }),
    )
    follow.observe(element)
    const settled = setTimeout(() => follow.disconnect(), UNFOLD_MS)
    return () => {
      clearTimeout(settled)
      follow.disconnect()
    }
  }, [open])

  return (
    <Collapsible.Root
      ref={row}
      open={open}
      onOpenChange={setOpen}
      className="border-t first:border-t-0"
    >
      <Collapsible.Trigger
        ref={trigger}
        className="flex w-full items-center gap-3 py-3.5 text-left text-sm font-medium hover:bg-muted/50 focus-visible:-outline-offset-2"
      >
        <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
        {title}
        <Icons.ChevronDown
          aria-hidden="true"
          className={cn(
            "ml-auto size-4 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </Collapsible.Trigger>
      <Collapsible.Content>
        <div className="border-t [&>div]:py-3">{children}</div>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

function commandNames(): [string, string][] {
  return [
    ["_execute_action", t("options.keys.command.openPopup")],
    ["fill-first", t("options.keys.command.fillFirst")],
    ["search-vaults", t("assist.search")],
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

function Shortcuts() {
  const [commands, setCommands] = useState<Browser.commands.Command[] | null>(
    null,
  )
  useEffect(() => {
    // Chrome edits shortcuts in another tab and sends no command-change event here.
    const refresh = () =>
      void browser.commands.getAll().then(setCommands, notifyError)
    refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [])

  return (
    <>
      {commandNames().map(([name, title]) => {
        const shortcut = commands?.find(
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
              commands && (
                <span className="text-sm text-muted-foreground">
                  {t("options.keys.shortcuts.notSet")}
                </span>
              )
            )}
          </Option>
        )
      })}
      <div className="flex justify-end border-t">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void browser.tabs.create({ url: "chrome://extensions/shortcuts" })
          }
        >
          <Icons.ExternalLink />
          {t("options.keys.shortcuts.change")}
        </Button>
      </div>
    </>
  )
}

function SettingsFile() {
  const fileInput = useRef<HTMLInputElement>(null)
  const [askingToImport, setAskingToImport] = useState(false)
  /** The settings file the confirmation asks about; kept while it fades out. */
  const [pendingImport, setPendingImport] = useState<{
    fileName: string
    settings: Partial<ExportedSettings>
  } | null>(null)

  const exportSettings = async () => {
    const data = settingsFile(
      await getSettings(),
      await getGeneratorOptions(),
      await fieldRules.getValue(),
    )
    downloadJson("keyward-settings.json", data)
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
        <Button variant="outline" onClick={() => fileInput.current?.click()}>
          {t("options.keys.import.button")}
        </Button>
        <JsonFileInput
          ref={fileInput}
          parse={importedSettings}
          onSelect={(fileName, settings) => {
            setPendingImport({ fileName, settings })
            setAskingToImport(true)
          }}
        />
      </Option>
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
