import { useCallback } from "react"
import { announce } from "@/components/keyward/announcer"
import { t } from "@/lib/i18n"
import { COPIED_FEEDBACK_MS, useTransientValue } from "./use-transient-value"

/**
 * Which button just copied, as `useTransientValue` keeps it for the check mark, and a screen
 * reader is told that the copy went through, as the label of a button in a list stays the same.
 */
export function useCopiedFeedback<T>(): [T | null, (value: T) => void] {
  const [copied, show] = useTransientValue<T>(COPIED_FEEDBACK_MS)
  const showCopied = useCallback(
    (value: T) => {
      show(value)
      announce(t("popup.copied"))
    },
    [show],
  )
  return [copied, showCopied]
}
