import { PencilIcon, RotateCcwIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { useAction } from "@/hooks/use-action"
import {
  defaultGeneratorOptions,
  generatorOptionsItem,
  needsSymbols,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import { Option } from "./parts"
import { PasswordFields } from "./password-fields"
import { generatorSummary, itemName } from "./site-rule-names"
import { useDefaultPassword } from "./use-site-preview"

/** Previewing a password or trying a different length never changes the saved default. */
export function DefaultPassword() {
  const saved = useDefaultPassword()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(defaultGeneratorOptions)
  const { busy, run } = useAction()
  const label = itemName("generator")
  const summary = saved && generatorSummary(saved)
  return (
    <Option name={label}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return
          if (next && saved) setDraft(saved)
          setOpen(next)
        }}
      >
        <DialogTrigger
          render={
            <Button
              variant="outline"
              disabled={!saved}
              className="h-auto min-h-8 max-w-full whitespace-normal"
            />
          }
          aria-label={`${label}: ${summary ?? ""}`}
        >
          {summary}
          <PencilIcon />
        </DialogTrigger>
        <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <div inert={busy} className="min-h-0 overflow-y-auto px-5">
            <PasswordFields
              scope="general"
              options={draft}
              limits={null}
              onChange={setDraft}
            />
          </div>
          <DialogFooter className="m-0 shrink-0 flex-row items-center justify-end bg-popover px-5 py-3">
            <Button
              variant="ghost"
              size="icon-sm"
              className="mr-auto"
              title={t("options.sites.defaults.resetPassword")}
              aria-label={t("options.sites.defaults.resetPassword")}
              disabled={
                busy || samePasswordOptions(draft, defaultGeneratorOptions)
              }
              onClick={() => setDraft(defaultGeneratorOptions)}
            >
              <RotateCcwIcon />
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button
              disabled={
                busy ||
                !saved ||
                needsSymbols(draft) ||
                samePasswordOptions(draft, saved)
              }
              onClick={() =>
                void run(async () => {
                  await generatorOptionsItem.setValue(draft)
                  setOpen(false)
                })
              }
            >
              {t("options.sites.dialog.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Option>
  )
}
