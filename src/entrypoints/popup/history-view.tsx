import { CheckIcon, CopyIcon, Trash2Icon } from "lucide-react"
import { useCallback, useMemo, useRef, useState } from "react"
import { callBackground, historyEntryOf } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { useCopyThrough } from "@/components/keyward/copy-through"
import { formatMonthDay, formatTimeAgo } from "@/components/keyward/format"
import { rowDetailClass } from "@/components/keyward/login-label"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { useCopiedFeedback } from "@/hooks/use-copied-feedback"
import type { GeneratorKind } from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { RevealButton, SECRET_MASK } from "./detail/detail-parts"
import { BackHeader } from "./header"
import { RetryLoad } from "./retry-load"

const COPY_LABELS: Record<GeneratorKind, MessageKey> = {
  password: "popup.history.copyPassword",
  passphrase: "popup.history.copyPassphrase",
  username: "popup.history.copyUsername",
}

function whenText(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes < 1) return t("popup.history.justNow")
  if (minutes < 60) return formatTimeAgo(minutes, "minute")
  const hours = Math.round(minutes / 60)
  if (hours < 24) return formatTimeAgo(hours, "hour")
  const days = Math.round(hours / 24)
  if (days < 2) return formatTimeAgo(days, "day")
  return formatMonthDay(at)
}

export function HistoryView({ onBack }: { onBack: () => void }) {
  const {
    data: received,
    update: updateEntries,
    error: loadError,
    reload,
  } = useBackgroundQuery("history.list", null, { onError: notifyError })
  // A background from before the kinds still sends entries in its own form until it reloads.
  const entries = useMemo(() => received?.map(historyEntryOf), [received])
  const [shown, setShown] = useState(false)
  const [askingToClear, setAskingToClear] = useState(false)
  const [copiedId, showCopied] = useCopiedFeedback<string>()

  const copy = useCallback(
    async (id: string) => {
      try {
        await callBackground("history.copy", { id })
        showCopied(id)
      } catch (error) {
        notifyError(error)
      }
    },
    [showCopied],
  )
  const list = useRef<HTMLDivElement>(null)
  useCopyThrough(
    list,
    useCallback(
      (from: Element) => {
        const id = from.closest("[data-entry]")?.getAttribute("data-entry")
        if (id) void copy(id)
      },
      [copy],
    ),
  )

  const clear = async () => {
    try {
      await callBackground("history.clear", null)
      updateEntries(() => [])
      setShown(false)
      // With nothing left, the clear button turns disabled and would drop the focus.
      document.querySelector<HTMLElement>("h1")?.focus()
    } catch (error) {
      notifyError(error)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader focusTitle title={t("popup.history.title")} onBack={onBack}>
        <div className="flex gap-0.5">
          <RevealButton
            shown={shown}
            showLabel={t("popup.history.show")}
            hideLabel={t("popup.history.hide")}
            disabled={!entries?.some((entry) => entry.kind !== "username")}
            onClick={() => setShown(!shown)}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            aria-label={t("popup.history.clear")}
            title={t("popup.history.clear")}
            disabled={!entries?.length}
            onClick={() => setAskingToClear(true)}
          >
            <Trash2Icon />
          </Button>
        </div>
      </BackHeader>
      <ConfirmDialog
        open={askingToClear}
        title={t("popup.history.clearTitle")}
        description={t("popup.cannotUndo")}
        confirmLabel={t("popup.history.clearAll")}
        onClose={() => setAskingToClear(false)}
        onConfirm={() => void clear()}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!entries && !!loadError && <RetryLoad onRetry={reload} />}
        {entries && !entries.length && (
          <p className="flex h-full items-center justify-center px-6 pb-12 text-center text-sm text-muted-foreground">
            {t("popup.history.empty")}
          </p>
        )}
        <div ref={list} className="flex flex-col gap-0.5 px-4 py-1">
          {entries?.map((entry) => {
            // Usernames are not secrets, so they show without the eye button.
            const visible = shown || entry.kind === "username"
            const copyLabel = t(COPY_LABELS[entry.kind])
            return (
              <div
                key={entry.id}
                className="group/row flex min-h-12 items-center gap-2.5 rounded-lg py-1.5 pr-1 pl-2 transition-colors hover:bg-muted/80 focus-within:bg-muted/80"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span
                    data-entry={visible ? entry.id : undefined}
                    className="font-mono text-sm font-medium select-all [overflow-wrap:anywhere]"
                  >
                    {visible ? entry.value : SECRET_MASK}
                  </span>
                  {/* A long host is cut, never the time after it. */}
                  <span
                    className={cn("flex min-w-0 gap-1 text-xs", rowDetailClass)}
                  >
                    {entry.host && (
                      <span className="truncate" title={entry.host}>
                        {entry.host}
                      </span>
                    )}
                    <span className="shrink-0">
                      {entry.host
                        ? `· ${whenText(entry.at)}`
                        : whenText(entry.at)}
                    </span>
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 hover:bg-background"
                  aria-label={copyLabel}
                  title={copyLabel}
                  onClick={() => void copy(entry.id)}
                >
                  {copiedId === entry.id ? <CheckIcon /> : <CopyIcon />}
                </Button>
              </div>
            )
          })}
        </div>
      </div>
      <Separator />
      <p className="px-6 py-2 text-xs text-muted-foreground">
        {t("popup.history.note")}
      </p>
    </div>
  )
}
