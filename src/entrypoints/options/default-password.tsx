import { RotateCcwIcon } from "lucide-react"
import { useState } from "react"
import { Button, ToolButton } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { useAction } from "@/hooks/use-action"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
  needsSymbols,
  samePasswordOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import { Option } from "./parts"
import { PasswordFields } from "./password-fields"
import { generatorSummary, itemName } from "./site-rule-names"

/** Previewing a password or trying a different length never changes the saved default. */
export function DefaultPassword({ saved }: { saved: GeneratorOptions }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(defaultGeneratorOptions)
  const { busy, run } = useAction()
  const label = itemName("generator")
  const summary = generatorSummary(saved)
  return (
    <Option name={label}>
      <Dialog.Root
        open={open}
        onOpenChange={(next) => {
          if (busy) return
          if (next) setDraft(saved)
          setOpen(next)
        }}
      >
        <Dialog.Trigger
          render={
            <Button
              variant="outline"
              className="h-auto min-h-8 max-w-full whitespace-normal"
            />
          }
          aria-label={`${label}: ${summary}`}
        >
          {summary}
        </Dialog.Trigger>
        <Dialog.Content className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <Dialog.Header className="shrink-0 border-b px-5 py-4 pr-12">
            <Dialog.Title>{label}</Dialog.Title>
          </Dialog.Header>
          <div inert={busy} className="min-h-0 overflow-y-auto px-5">
            <PasswordFields
              scope="general"
              options={draft}
              limits={null}
              onChange={setDraft}
            />
          </div>
          <Dialog.Footer className="m-0 shrink-0 flex-row items-center justify-end bg-popover px-5 py-3">
            <ToolButton
              className="mr-auto"
              actionLabel={t("options.sites.defaults.resetPassword")}
              disabled={
                busy || samePasswordOptions(draft, defaultGeneratorOptions)
              }
              onClick={() => setDraft(defaultGeneratorOptions)}
            >
              <RotateCcwIcon />
            </ToolButton>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button
              disabled={
                busy || needsSymbols(draft) || samePasswordOptions(draft, saved)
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
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog.Root>
    </Option>
  )
}
