import { storage } from "wxt/utils/storage"
import { sha256, utf8 } from "@/lib/bytes"
import type { LoginMethod, MethodHint } from "@/lib/login-method"
import { serialQueue } from "@/lib/serial-queue"
import { loginHintPosition, rememberLoginMethods } from "@/lib/settings"

const write = serialQueue()

const prefix = "loginMethod."
async function keyOf(origin: string) {
  return `local:${prefix}${(await sha256(utf8(origin))).toBase64()}` as const
}

export async function loginHint(origin: string) {
  if (!(await rememberLoginMethods.getValue())) return null
  return storage.getItem<MethodHint>(await keyOf(origin))
}

export function setLoginHint(origin: string, hint: MethodHint | null) {
  return write(async () => {
    const key = await keyOf(origin)
    if (!(await rememberLoginMethods.getValue())) return
    if (hint === null) await storage.removeItem(key)
    else await storage.setItem(key, hint)
  })
}

export function rememberLoginChoice(origin: string, method: LoginMethod) {
  return write(async () => {
    const key = await keyOf(origin)
    if (!(await rememberLoginMethods.getValue())) return false
    const previous = await storage.getItem<MethodHint>(key)
    if (previous === "off" || previous?.pinned || previous?.method === method)
      return false
    await storage.setItem(key, { method, pinned: false })
    return true
  })
}

export async function loginHintConfig(origin: string) {
  if (!(await rememberLoginMethods.getValue())) return {}
  const [hint, position] = await Promise.all([
    storage.getItem<MethodHint>(await keyOf(origin)),
    loginHintPosition.getValue(),
  ])
  return { loginHintPosition: position, ...(hint ? { loginHint: hint } : {}) }
}

export function clearLoginChoices() {
  return write(async () => {
    const local = browser.storage.local
    const keys = (await local.getKeys()).filter((key) => key.startsWith(prefix))
    if (!keys.length) return
    const entries = await local.get(keys)
    // A site the user excluded should stay excluded after clearing history.
    const choices = keys.filter((key) => entries[key] !== "off")
    if (choices.length) await local.remove(choices)
  })
}
