import { DownloadIcon, EllipsisIcon, UploadIcon } from "lucide-react"
import { useRef, useState } from "react"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify, notifyError } from "@/components/keyward/notify"
import { ToolButton } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import { fieldRules } from "@/lib/saved-fields"
import {
  getSettings,
  importedSitePreferences,
  type SitePreferences,
  sitePreferencesFile,
  updateSettings,
} from "@/lib/settings"
import { downloadJson } from "./download-file"
import { JsonFileInput } from "./json-file-input"

const exports = [
  { fields: false, label: "options.sites.export" },
  { fields: true, label: "options.sites.exportFields" },
] as const

export function SiteFiles() {
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<{
    file: string
    data: SitePreferences
  } | null>(null)
  async function download(includeFields = false) {
    const file = sitePreferencesFile(
      await getSettings(),
      includeFields ? await fieldRules.getValue() : undefined,
    )
    downloadJson("keyward-site-rules.json", file)
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          render={
            <ToolButton
              className="text-muted-foreground hover:text-foreground"
              aria-label={t("options.sites.files")}
            />
          }
        >
          <EllipsisIcon />
        </Menu.Trigger>
        <Menu.Content align="end" className="w-auto">
          {exports.map(({ fields, label }) => (
            <Menu.Item
              key={label}
              onClick={() => void download(fields).catch(notifyError)}
            >
              <DownloadIcon />
              {t(label)}
            </Menu.Item>
          ))}
          {Menu.action(UploadIcon, t("options.sites.import"), () =>
            input.current?.click(),
          )}
        </Menu.Content>
      </Menu.Root>
      <JsonFileInput
        ref={input}
        parse={importedSitePreferences}
        onSelect={(file, data) => {
          setPending({ file, data })
          setOpen(true)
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
