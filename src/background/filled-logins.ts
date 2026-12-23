import { possibleCodePrefixes } from "@/lib/appended-code"
import { randomBytes, sha256, utf8 } from "@/lib/bytes"
import { sessionMap } from "./session-map"

/** A login submitted within this time after Keyward filled it is compared with what was filled. */
const FILL_TTL_MS = 5 * 60_000

interface FilledLogin {
  site: string
  vaultId: string
  loginId: string
  /** In Base64, as `digest` is. */
  salt: string
  digest: string
  at: number
}

/**
 * The login Keyward last filled in each tab, with a salted digest of the password it filled.
 * Passwords does not show a saved password without Touch ID, so this is how a login submitted
 * afterwards is told to carry a password the user typed instead.
 */
const filledLogins = sessionMap<FilledLogin>("session:fill.logins")

async function digestOf(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<string> {
  return (await sha256(salt, utf8(password))).toBase64()
}

/** Records the login filled in the tab, replacing the tab's earlier fill; only a salted digest of the password is kept. */
export async function rememberFill(
  tabId: number,
  site: string,
  vaultId: string,
  loginId: string,
  password: string,
): Promise<void> {
  const salt = randomBytes(16)
  const digest = await digestOf(password, salt)
  await filledLogins.update(tabId, () => ({
    site,
    vaultId,
    loginId,
    salt: salt.toBase64(),
    digest,
    at: Date.now(),
  }))
}

/** The login Keyward filled in the tab on `site` moments ago. */
async function recentFill(
  tabId: number,
  site: string,
): Promise<FilledLogin | null> {
  const filled = await filledLogins.get(tabId)
  if (filled?.site !== site || Date.now() - filled.at > FILL_TTL_MS) return null
  return filled
}

async function filledWith(
  filled: FilledLogin,
  password: string,
): Promise<boolean> {
  const salt = Uint8Array.fromBase64(filled.salt)
  return filled.digest === (await digestOf(password, salt))
}

/**
 * Whether a password submitted in the tab is the one Keyward filled for this login moments ago;
 * undefined when it filled no password for the login there lately.
 */
export async function isFilledPassword(
  tabId: number,
  site: string,
  vaultId: string,
  loginId: string,
  password: string,
): Promise<boolean | undefined> {
  const filled = await recentFill(tabId, site)
  if (filled?.vaultId !== vaultId || filled.loginId !== loginId)
    return undefined
  return filledWith(filled, password)
}

/** The login Keyward last filled in the tab on `site` if its password matches `password`. */
export async function filledLoginMatching(
  tabId: number,
  site: string,
  password: string,
): Promise<{ vaultId: string; loginId: string } | null> {
  const filled = await recentFill(tabId, site)
  if (!filled || !(await filledWith(filled, password))) return null
  return { vaultId: filled.vaultId, loginId: filled.loginId }
}

/** Check the recent fill even if the vault has subsequently locked. */
export async function appendedToFill(
  tabId: number,
  site: string,
  host: string,
  submitted: string,
) {
  const filled = await recentFill(tabId, site)
  if (!filled) return false
  for (const prefix of possibleCodePrefixes(host, submitted)) {
    if (await filledWith(filled, prefix)) return true
  }
  return false
}

export function forgetFill(tabId: number): Promise<void> {
  return filledLogins.remove(tabId)
}
