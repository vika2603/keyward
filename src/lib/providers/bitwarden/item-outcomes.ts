import { isRecord } from "@/lib/guards"
import { valueAt } from "./api"

/**
 * What a change of one item did on the server, so the stored sync can follow it without
 * downloading the whole vault again.
 */
export type ItemOutcome =
  /** The server's copy of an item it created or changed; `id` names the item that was changed. */
  | { kind: "saved"; reply: unknown; id?: string }
  | { kind: "trashed"; id: string }
  | { kind: "purged"; id: string }

/** The outcome of a request answered with the server's copy of an item; `id` when it changed that item. */
export function savedItem(reply: unknown, id?: string): ItemOutcome {
  return { kind: "saved", reply, id }
}

/** A sync's data with one item changed; `cipher` is the item as now stored, null once purged. */
export interface AppliedOutcome {
  data: Record<string, unknown>
  id: string
  cipher: Record<string, unknown> | null
}

/**
 * Fields a reply about one item may leave out because they belong to the account's view of the
 * item rather than to the item, which a sync gives. A reply that lacks one keeps the stored value.
 */
const ACCOUNT_FIELDS = [
  "CollectionIds",
  "FolderId",
  "Favorite",
  "Edit",
  "ViewPassword",
  "Permissions",
]

/** The record with `name` set, whatever the case of the key it had for it. */
function withField(
  record: Record<string, unknown>,
  name: string,
  value: unknown,
): Record<string, unknown> {
  const lower = name.toLowerCase()
  const kept = Object.entries(record).filter(
    ([key]) => key.toLowerCase() !== lower,
  )
  return { ...Object.fromEntries(kept), [name]: value }
}

/** The stored item a reply replaces, with what the reply leaves out taken from the stored one. */
function savedCipher(
  reply: Record<string, unknown>,
  stored: Record<string, unknown> | undefined,
): Record<string, unknown> {
  let cipher = reply
  for (const field of ACCOUNT_FIELDS) {
    const storedValue = valueAt(stored, field)
    if (valueAt(reply, field) === undefined && storedValue !== undefined)
      cipher = withField(cipher, field, storedValue)
  }
  return cipher
}

/** An item of an organization is listed by its collections, so it needs them. */
function lacksCollections(cipher: Record<string, unknown>): boolean {
  const organizationId = valueAt(cipher, "OrganizationId")
  const isShared = typeof organizationId === "string" && organizationId !== ""
  return isShared && !Array.isArray(valueAt(cipher, "CollectionIds"))
}

/** The item list of a sync's data, under whatever case of `Ciphers` it has. */
function cipherListOf(
  data: Record<string, unknown>,
): { key: string; list: unknown[] } | null {
  const key = Object.keys(data).find(
    (candidate) => candidate.toLowerCase() === "ciphers",
  )
  const list = key === undefined ? undefined : data[key]
  if (key === undefined || !Array.isArray(list)) return null
  return { key, list }
}

/**
 * The item as stored after it was trashed or saved, or null when it cannot be: a trashed item is
 * not in the data, or the reply is not an item, names another item, or lacks what the lists need.
 */
function changedCipher(
  outcome: Exclude<ItemOutcome, { kind: "purged" }>,
  id: string,
  stored: unknown,
  now: Date,
): Record<string, unknown> | null {
  if (outcome.kind === "trashed") {
    if (!isRecord(stored)) return null
    return withField(stored, "DeletedDate", now.toISOString())
  }
  const reply = outcome.reply
  const namesAnotherItem = outcome.id !== undefined && outcome.id !== id
  if (!isRecord(reply) || namesAnotherItem) return null
  if (typeof valueAt(reply, "Type") !== "number") return null
  const cipher = savedCipher(reply, isRecord(stored) ? stored : undefined)
  return lacksCollections(cipher) ? null : cipher
}

/**
 * The sync's data with the outcome applied, or null when it cannot be: the reply is not an item,
 * names another item, or lacks what the lists need, or the item is not in the data.
 */
export function applyOutcome(
  data: Record<string, unknown>,
  outcome: ItemOutcome,
  now: Date,
): AppliedOutcome | null {
  const cipherList = cipherListOf(data)
  if (!cipherList) return null
  const { key: ciphersKey, list: ciphers } = cipherList
  const id =
    outcome.kind === "saved" ? valueAt(outcome.reply, "Id") : outcome.id
  if (typeof id !== "string" || !id) return null
  const index = ciphers.findIndex((entry) => valueAt(entry, "Id") === id)
  const stored: unknown = ciphers[index]
  const withCiphers = (list: unknown[]) => ({ ...data, [ciphersKey]: list })

  if (outcome.kind === "purged") {
    if (index < 0) return null
    return {
      data: withCiphers(ciphers.filter((_, position) => position !== index)),
      id,
      cipher: null,
    }
  }

  const cipher = changedCipher(outcome, id, stored, now)
  if (!cipher) return null
  const next =
    index < 0
      ? [...ciphers, cipher]
      : ciphers.map((entry, position) => (position === index ? cipher : entry))
  return { data: withCiphers(next), id, cipher }
}
