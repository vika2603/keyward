import { useCallback, useRef, useState } from "react"
import { errorCodeOf, errorMessage } from "@/components/keyward/errors"
import { notifyError } from "@/components/keyward/notify"
import type { ErrorCode } from "@/lib/error-codes"

const NO_FIELD_CODES: readonly ErrorCode[] = []

/**
 * An action a view runs in the background. `busy` holds while it runs, and starting it again
 * meanwhile does nothing, so a double click sends it once. A failure shows as a toast, except one
 * whose code is in `fieldCodes`, such as a wrong master password: its message is `fieldMessage`,
 * for the form to show next to the field it concerns. Pass `fieldCodes` as a constant, as `run`
 * changes with it.
 */
export function useAction(fieldCodes: readonly ErrorCode[] = NO_FIELD_CODES) {
  const [busy, setBusy] = useState(false)
  const [fieldMessage, setFieldMessage] = useState<string | null>(null)
  // The state above reaches the view only once it renders again, after a second click may be in.
  const running = useRef(false)

  /** Runs the action; false when it failed or another run was still going. */
  const run = useCallback(
    async (action: () => Promise<unknown>): Promise<boolean> => {
      if (running.current) return false
      running.current = true
      setBusy(true)
      setFieldMessage(null)
      try {
        await action()
        return true
      } catch (error) {
        const code = errorCodeOf(error)
        const fieldLocal = fieldCodes.some((fieldCode) => fieldCode === code)
        if (fieldLocal) setFieldMessage(errorMessage(error))
        else notifyError(error)
        return false
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [fieldCodes],
  )
  return { busy, fieldMessage, setFieldMessage, run }
}
