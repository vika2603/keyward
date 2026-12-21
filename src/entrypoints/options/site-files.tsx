import { DownloadIcon, EllipsisIcon, UploadIcon } from "lucide-react"
import { useRef, useState } from "react"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import { fieldRules } from "@/lib/saved-fields"
import {
  importedSitePreferences,
  type Settings,
  type SitePreferences,
  sitePreferencesFile,
  updateSettings,
} from "@/lib/settings"

export function SiteFiles({ settings }: { settings: Settings }) {
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<{
    file: string
    data: SitePreferences
  } | null>(null)
  async function download(includeFields = false) {
    const file = sitePreferencesFile(
      settings,
      includeFields ? await fieldRules.getValue() : undefined,
    )
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
    )
    const link = document.createElement("a")
    link.href = url
    link.download = "keyward-site-rules.json"
    link.click()
    URL.revokeObjectURL(url)
  }

  async function choose(file: File) {
    const data = await file
      .text()
      .then((text) => importedSitePreferences(JSON.parse(text)))
      .catch(() => null)
    if (!data) {
      notify(t("options.keys.import.failed"), "error")
      return
    }
    setPending({ file: file.name, data })
    setOpen(true)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("options.sites.files")}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuItem onClick={() => void download().catch(notifyError)}>
            <DownloadIcon />
            {t("options.sites.export")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void download(true).catch(notifyError)}
          >
            <DownloadIcon />
            {t("options.sites.exportFields")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => input.current?.click()}>
            <UploadIcon />
            {t("options.sites.import")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={input}
        hidden
        type="file"
        accept="application/json,.json"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ""
          if (file) void choose(file)
        }}
      />
      {pending && (
        <ConfirmDialog
          open={open}
          title={t("options.keys.import.confirmTitle", { file: pending.file })}
          description={
            t("options.sites.replace", {
              sites: pending.data.sites.length,
              rules: pending.data.rules.length,
            }) +
            (pending.data.fieldRoles
              ? " " +
                t("options.sites.replaceFields", {
                  count: pending.data.fieldRoles.length,
                })
              : "")
          }
          confirmLabel={t("options.keys.import.confirm")}
          onClose={() => setOpen(false)}
          onConfirm={() =>
            void updateSettings(
              { sites: pending.data.sites, rules: pending.data.rules },
              undefined,
              pending.data.fieldRoles,
            )
              .then(() => notify(t("options.keys.import.done"), "success"))
              .catch(notifyError)
          }
        />
      )}
    </>
  )
}
