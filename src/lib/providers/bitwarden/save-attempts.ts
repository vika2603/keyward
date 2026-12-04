import { storage } from "wxt/utils/storage"
import { serialQueue } from "@/lib/serial-queue"
import { NetworkError } from "./api"

/**
 * For each attempt to save a login that may have stored it without a result, by `vaultId|attempt`:
 * the IDs of the vault's copies of the login from before the attempt. Session storage outlasts a
 * service worker that stops during the save, so its retry still tells a copy that try stored from
 * one the vault had before.
 */
const attemptsItem = storage.defineItem<Record<string, string[]>>(
  "session:bitwarden.saveAttempts",
  { fallback: {} },
)
/** Changes to the stored attempts run one after another, so none is lost. */
const attemptsChange = serialQueue()

const attemptKey = (vaultId: string, attempt: string) => `${vaultId}|${attempt}`

async function earlierCopies(
  vaultId: string,
  attempt: string,
): Promise<string[] | null> {
  return (await attemptsItem.getValue())[attemptKey(vaultId, attempt)] ?? null
}

function rememberAttempt(
  vaultId: string,
  attempt: string,
  knownIds: readonly string[],
): Promise<void> {
  return attemptsChange(async () => {
    const attempts = await attemptsItem.getValue()
    await attemptsItem.setValue({
      ...attempts,
      [attemptKey(vaultId, attempt)]: [...knownIds],
    })
  })
}

function forgetAttempt(vaultId: string, attempt: string): Promise<void> {
  return attemptsChange(async () => {
    const key = attemptKey(vaultId, attempt)
    const kept = Object.entries(await attemptsItem.getValue()).filter(
      ([stored]) => stored !== key,
    )
    await attemptsItem.setValue(Object.fromEntries(kept))
  })
}

/** Where a vault keeps copies of the login being saved: their IDs as last synced, and after a sync. */
export interface StoredCopies {
  current(): Promise<string[]>
  afterSync(): Promise<string[]>
}

/**
 * Stores a new login with `create` for an attempt that may take more than one try. `create` can
 * store the login on the server and still fail, as when the server's reply comes after the request
 * gave up; such a try counts as done once a sync shows a copy of the login that the vault did not
 * have before the attempt. A try that ended without any result, as one a stopped service worker cut
 * short, leaves the next try to look for that copy first and create none when it finds one.
 */
export async function createUnlessStored(
  vaultId: string,
  attempt: string,
  copies: StoredCopies,
  create: () => Promise<void>,
): Promise<void> {
  const earlier = await earlierCopies(vaultId, attempt)
  const knownIds = earlier ?? (await copies.current())
  const storedSince = async () =>
    (await copies.afterSync()).some((id) => !knownIds.includes(id))
  if (earlier && (await storedSince())) {
    await forgetAttempt(vaultId, attempt)
    return
  }
  if (!earlier) await rememberAttempt(vaultId, attempt, knownIds)
  try {
    await create()
  } catch (error) {
    const outcomeUnknown = error instanceof NetworkError
    const storedAnyway =
      outcomeUnknown && (await storedSince().catch(() => false))
    if (!storedAnyway) {
      // After a try without a result, the next one still looks for the copy it may have stored.
      if (!outcomeUnknown) await forgetAttempt(vaultId, attempt)
      throw error
    }
  }
  await forgetAttempt(vaultId, attempt)
}
