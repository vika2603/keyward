import { toast } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { errorMessage, isUnsupportedRequest } from "./errors"

/**
 * Shows a short message at the bottom of the view; the same message shown again replaces it.
 * "success" marks an action that went through, "info" a neutral notice.
 */
export function notify(
  text: string,
  type: "success" | "info" | "error" = "info",
): void {
  toast.add({ id: `${type}:${text}`, type, title: text })
}

/** Shows that something was done, with a button that takes it back. */
export function notifyWithUndo(text: string, onUndo: () => void): void {
  let used = false
  const id = toast.add({
    type: "success",
    title: text,
    actionProps: {
      children: t("common.undo"),
      onClick: () => {
        if (used) return
        used = true
        toast.close(id)
        onUndo()
      },
    },
  })
}

/**
 * Shows an error as a toast. A request the background lacks gets an explanation rather than an
 * error: reloading Keyward would end the Passwords pairing and lock Bitwarden, so the feature
 * waits for Keyward's next start.
 */
export function notifyError(error: unknown): void {
  if (isUnsupportedRequest(error)) {
    toast.add({
      id: "unsupported",
      type: "info",
      title: t("error.unsupported"),
      description: t("error.unsupported.detail"),
    })
    return
  }
  const text = errorMessage(error)
  if (text) notify(text, "error")
}

/** Runs a request and shows its error as a toast; null when it failed. */
export async function requestOrNotify<T>(
  request: () => Promise<T>,
): Promise<T | null> {
  try {
    return await request()
  } catch (error) {
    notifyError(error)
    return null
  }
}
