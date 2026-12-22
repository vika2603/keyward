import { storage } from "wxt/utils/storage"
import { sha256, utf8 } from "./bytes"
import { APPLE_VAULT_ID } from "./providers/apple/vault-id"
import { serialQueue } from "./serial-queue"

export const colors = ["#e07940", "#16866c", "#4476d4", "#9562c5", "#d05276"]
export type LoginTools = { nickname: string; color: string; links: string[] }
export const loginTools = storage.defineItem<Record<string, LoginTools>>(
  "local:loginTools",
  { fallback: {} },
)
const write = serialQueue()

export async function toolKey(vaultId: string, loginId: string) {
  // Bitwarden already uses opaque item IDs. Apple IDs can contain account names.
  const key = JSON.stringify([vaultId, loginId])
  if (vaultId !== APPLE_VAULT_ID) return key
  return (await sha256(utf8(key))).toBase64()
}

export function shortcutUrl(input: string) {
  try {
    const url = new URL(input)
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.href.length > 1024
    )
      return null
    return url.href
  } catch {
    return null
  }
}

export function saveTools(key: string, tools: LoginTools) {
  return write(async () => {
    const next = { ...(await loginTools.getValue()) }
    if (tools.nickname || tools.color || tools.links.length) next[key] = tools
    else delete next[key]
    await loginTools.setValue(next)
  })
}

export function passkeySetup(host?: string) {
  switch (host?.toLowerCase()) {
    case "github.com":
      return "https://github.com/settings/security"
    case "accounts.google.com":
    case "google.com":
    case "myaccount.google.com":
      return "https://myaccount.google.com/signinoptions/passkeys"
    default:
      return null
  }
}
