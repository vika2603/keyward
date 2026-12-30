import type { StoredPasskey } from "@/lib/passkeys/types"
import {
  type CustomField,
  type NewLogin,
  VaultError,
  type VaultProvider,
  type Website,
} from "@/lib/providers/types"
import { normalizeSiteInput } from "@/lib/site"
import type { VaultRecord } from "@/lib/vault-record"
import { VaultSteps } from "./vault-step"

/**
 * A login's fields as another vault takes them. The folder is left out: where the copy
 * goes is the caller's choice.
 */
export interface FullLogin {
  /** Empty to name the login after its site. */
  name: string
  username: string
  password: string
  uris: Website[]
  notes: string
  totp: string
  customFields: CustomField[]
  reprompt: boolean
  fido2Credentials?: StoredPasskey[]
}

/** A note's fields as another vault takes them; the folder is left out as for logins. */
interface FullNote {
  record?: VaultRecord
  name: string
  text: string
  customFields: CustomField[]
  reprompt: boolean
}

/**
 * An item read in full, or withheld when the vault asks for the master password again before it
 * gives the secrets. `editable` tells whether Keyward may change or delete the source item.
 */
type FullRead<Item> =
  | { withheld: true; editable: boolean }
  | { withheld: false; editable: boolean; hasAttachments: boolean; item: Item }

/** The first saved address that reads as a web address, or null when the login has none. */
export function primaryUrlOf(uris: readonly string[]): URL | null {
  for (const uri of uris) {
    const parsed = normalizeSiteInput(uri)
    if (parsed) return parsed
  }
  return null
}

/** Maps a full login to the fields a destination vault accepts. */
export function loginCopyOf(
  login: FullLogin,
  destination: {
    url: URL | null
    folderId: string | null
    keepsPasskeys: boolean
  },
): NewLogin {
  return {
    url: destination.url,
    username: login.username,
    password: login.password,
    details: {
      name: login.name,
      notes: login.notes,
      totp: login.totp,
      customFields: login.customFields,
      folderId: destination.folderId,
      reprompt: login.reprompt,
      uris: login.uris,
      fido2Credentials: destination.keepsPasskeys
        ? login.fido2Credentials
        : undefined,
    },
  }
}

/** A saved address as a website: a bare host, as Passwords lists its sites, becomes its https origin. */
function websiteOf(uri: string): Website {
  const saved = uri.trim()
  const host = saved.includes("://") ? null : normalizeSiteInput(saved)
  return { uri: host?.origin ?? saved, match: null }
}

/**
 * Reads a login with every field Keyward can give another vault. A login Keyward may edit comes
 * from its edit form. Any other login comes from its details: its addresses as listed, with a bare
 * host given as its https origin; its name, or else empty; no authenticator key; and no master
 * password re-prompt.
 */
export async function readFullLogin(
  provider: VaultProvider,
  vaultId: string,
  loginId: string,
  parentId?: number,
): Promise<FullRead<FullLogin>> {
  const details = await provider.details(vaultId, loginId, null)
  if (details.secretsWithheld)
    return { withheld: true, editable: details.editable }
  const passkeys = provider.passkeys
    ? await provider.passkeys(vaultId, loginId)
    : []
  const fido2Credentials = passkeys.length ? passkeys : undefined
  if (details.editable && provider.editable) {
    const editable = await provider.editable(vaultId, loginId)
    return {
      withheld: false,
      hasAttachments: Boolean(details.attachments?.length),
      editable: true,
      item: {
        name: editable.name,
        username: editable.username,
        password: editable.password,
        uris: editable.uris,
        notes: editable.notes,
        totp: editable.totp,
        customFields: editable.customFields,
        reprompt: editable.reprompt === true,
        fido2Credentials,
      },
    }
  }
  const credential = await new VaultSteps(
    provider,
    vaultId,
    parentId,
  ).readCredential(loginId, null)
  return {
    withheld: false,
    hasAttachments: Boolean(details.attachments?.length),
    editable: details.editable,
    item: {
      name: details.name ?? "",
      username: credential.username,
      password: credential.password,
      uris: details.uris.filter((uri) => uri.trim() !== "").map(websiteOf),
      notes: details.notes ?? "",
      totp: "",
      customFields: details.customFields ?? [],
      reprompt: false,
      fido2Credentials,
    },
  }
}

/**
 * Reads a secure note in full: from its edit form when Keyward may edit it, otherwise from its
 * details without a master password re-prompt.
 */
export async function readFullNote(
  provider: VaultProvider,
  vaultId: string,
  noteId: string,
): Promise<FullRead<FullNote>> {
  if (!provider.note)
    throw new VaultError("This vault does not keep secure notes", "unsupported")
  const details = await provider.note(vaultId, noteId)
  if (details.withheld) return { withheld: true, editable: details.editable }
  if (details.editable && provider.editableNote) {
    const editable = await provider.editableNote(vaultId, noteId)
    return {
      withheld: false,
      hasAttachments: Boolean(details.attachments?.length),
      editable: true,
      item: {
        name: editable.name,
        text: editable.text,
        record: editable.record,
        customFields: editable.customFields,
        reprompt: editable.reprompt === true,
      },
    }
  }
  return {
    withheld: false,
    hasAttachments: Boolean(details.attachments?.length),
    editable: details.editable,
    item: {
      name: details.name,
      text: details.text ?? "",
      record: details.record,
      customFields: details.customFields ?? [],
      reprompt: false,
    },
  }
}
