import { storage } from "wxt/utils/storage"
import { serialQueue } from "@/lib/serial-queue"
import { isLoopbackHost } from "@/lib/site"
import { pageKeyOf } from "./recent-generated"

type Field = "username" | "email" | "password"
type Draft = {
  page: string
  started: number
  values: Partial<Record<Field, string>>
}
const write = serialQueue()
const lifetime = 600_000
const prefix = "registration-expiry."
export function expireRegistration(name: string) {
  if (!name.startsWith(prefix)) return
  const tabId = Number(name.slice(prefix.length))
  if (!Number.isSafeInteger(tabId)) return
  return write(async () => {
    const stored = await storage.getItem<Draft>(key(tabId))
    if (stored && Date.now() >= stored.started + lifetime)
      await storage.removeItem(key(tabId))
  })
}
const key = (tabId: number): `session:${string}` =>
  `session:registration.${tabId}`
export async function registrationDraft(tabId: number, page: URL) {
  const draft = await storage.getItem<Draft>(key(tabId))
  if (
    !draft ||
    draft.page !== pageKeyOf(page) ||
    Date.now() - draft.started >= lifetime
  )
    return null
  return draft
}
export function rememberRegistration(
  tabId: number,
  page: URL,
  field: Field,
  value: string,
) {
  if (
    page.protocol !== "https:" &&
    !(page.protocol === "http:" && isLoopbackHost(page.hostname))
  )
    return
  return write(async () => {
    const draft = await registrationDraft(tabId, page)
    const started = draft?.started ?? Date.now()
    if (!draft)
      await browser.alarms
        .create(prefix + tabId, { when: started + lifetime })
        .catch(() => {})
    await storage.setItem<Draft>(key(tabId), {
      page: pageKeyOf(page),
      started,
      values: { ...draft?.values, [field]: value },
    })
  })
}
export function forgetRegistration(tabId: number) {
  return write(async () => {
    await storage.removeItem(key(tabId))
    await browser.alarms.clear(prefix + tabId)
  })
}
