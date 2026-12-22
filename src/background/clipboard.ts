import { clipboardWrite, secretCopied } from "@/lib/clipboard-message"
import { isRecord } from "@/lib/guards"
import { VaultError } from "@/lib/providers/types"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings } from "@/lib/settings"

const OFFSCREEN_PATH = "/offscreen.html"
export const CLEAR_CLIPBOARD_ALARM = "clearClipboard"

/** A write and its clear timer belong together, even when several copies arrive at once. */
const clipboardTurn = serialQueue()
let lastCopyAt = 0

/** Clipboard writes go through an offscreen document, so they work after the popup has closed. */
async function ensureOffscreen(): Promise<void> {
  const url = browser.runtime.getURL(OFFSCREEN_PATH)
  const contexts = await browser.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT" as Browser.runtime.ContextType],
    documentUrls: [url],
  })
  if (contexts.length) return
  await browser.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ["CLIPBOARD" as Browser.offscreen.Reason],
    justification: "Copy logins to the clipboard and clear them after a while",
  })
}

async function write(text: string): Promise<void> {
  await ensureOffscreen()
  try {
    const reply = await browser.runtime.sendMessage(clipboardWrite(text))
    if (!isRecord(reply) || reply.ok !== true)
      throw new VaultError("Could not write to the clipboard", "clipboard")
  } finally {
    // The queue keeps the next write from racing teardown. A failed close must
    // not prevent a successful copy from getting its clear alarm.
    await browser.offscreen.closeDocument().catch(() => {})
  }
}

/** Copies text; a secret is overwritten after the time set in the settings. */
export function copyText(text: string, secret: boolean): Promise<void> {
  return clipboardTurn(async () => {
    const seconds = secret ? (await getSettings()).clipboardClearSeconds : null
    await write(text)
    lastCopyAt = Date.now()
    await secretCopied.setValue(secret)
    if (seconds === null) {
      await browser.alarms.clear(CLEAR_CLIPBOARD_ALARM)
      return
    }
    await browser.alarms.create(CLEAR_CLIPBOARD_ALARM, {
      when: lastCopyAt + seconds * 1000,
    })
  })
}

/** A timer that fired during a later copy belongs to the previous clipboard contents. */
export function clearClipboard(scheduledTime: number): Promise<void> {
  return clipboardTurn(async () => {
    if (scheduledTime > lastCopyAt) {
      await write("")
      await secretCopied.removeValue()
    }
  })
}
