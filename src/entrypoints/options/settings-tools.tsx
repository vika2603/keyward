import {
  ChevronDownIcon,
  ExternalLinkIcon,
  FileJsonIcon,
  KeyboardIcon,
  type LucideIcon,
} from "lucide-react"
import {
  type ChangeEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
import { downloadJson } from "./download-json"
import { currentHash } from "./navigation"
import { Card, Option } from "./parts"

/** A little longer than a folded section takes to unfold. */
const UNFOLD_MS = 300

export function SettingsTools() {
  return (
    <Card>
      <ToolRow
        title={t("options.keys.shortcuts.title")}
        icon={KeyboardIcon}
        initiallyOpen={currentHash() === "keys"}
      >
        <Shortcuts />
      </ToolRow>
      <ToolRow title={t("options.keys.file.title")} icon={FileJsonIcon}>
        <SettingsFile />
      </ToolRow>
    </Card>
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
    <Collapsible
      ref={row}
      open={open}
      onOpenChange={setOpen}
      className="border-t first:border-t-0"
    >
      <CollapsibleTrigger
        ref={trigger}
        className="flex w-full items-center gap-3 px-5 py-3.5 text-left text-sm font-medium hover:bg-muted/50 focus-visible:-outline-offset-2"
      >
        <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
        {title}
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "ml-auto size-4 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="border-t [&>div]:py-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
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
      <div className="flex justify-end border-t px-5">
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
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => void chooseImport(event)}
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
