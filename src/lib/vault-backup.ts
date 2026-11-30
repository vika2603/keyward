import { utf8 } from "@/lib/bytes"
import type { StoredPasskey } from "@/lib/passkeys/types"
import type { EditableLogin, EditableNote, Folder } from "@/lib/providers/types"

const BACKUP_FORMAT = "keyward-encrypted-backup"
const BACKUP_VERSION = 1
const PBKDF2_ITERATIONS = 600_000
const MIN_PBKDF2_ITERATIONS = 1000
const MAX_PBKDF2_ITERATIONS = 10_000_000
const SALT_BYTES = 16
const IV_BYTES = 12

export interface BackupLogin extends EditableLogin {
  fido2Credentials?: StoredPasskey[]
}

export interface VaultBackupPayload {
  vaultLabel: string
  exportedAt: string
  folders: Folder[]
  logins: BackupLogin[]
  notes: EditableNote[]
}

export interface EncryptedVaultBackup {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  exportedAt: string
  vaultLabel: string
  kdf: {
    algorithm: "PBKDF2"
    hash: "SHA-256"
    iterations: number
    salt: string
  }
  cipher: {
    algorithm: "AES-GCM"
    iv: string
    data: string
  }
}

export interface BackupVerificationSummary {
  vaultLabel: string
  exportedAt: string
  folderCount: number
  loginCount: number
  noteCount: number
}

function toBase64(bytes: Uint8Array): string {
  return bytes.toBase64()
}

function fromBase64(encoded: string): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.fromBase64(encoded)
  return new Uint8Array(bytes)
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    utf8(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  )
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt,
      iterations,
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  )
}

/** Encrypts a vault snapshot under `passphrase` using PBKDF2-SHA256 and AES-256-GCM. */
export async function encryptVaultBackup(
  payload: VaultBackupPayload,
  passphrase: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<EncryptedVaultBackup> {
  if (!passphrase) throw new Error("Backup passphrase cannot be empty")
  const salt = new Uint8Array(new ArrayBuffer(SALT_BYTES))
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES))
  crypto.getRandomValues(salt)
  crypto.getRandomValues(iv)

  const key = await deriveAesKey(passphrase, salt, iterations, ["encrypt"])
  const plaintext = utf8(JSON.stringify(payload))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  )

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: payload.exportedAt,
    vaultLabel: payload.vaultLabel,
    kdf: {
      algorithm: "PBKDF2",
      hash: "SHA-256",
      iterations,
      salt: toBase64(salt),
    },
    cipher: {
      algorithm: "AES-GCM",
      iv: toBase64(iv),
      data: toBase64(ciphertext),
    },
  }
}

function isEncryptedBackup(value: unknown): value is EncryptedVaultBackup {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  if (record.format !== BACKUP_FORMAT || record.version !== BACKUP_VERSION)
    return false
  const kdf = record.kdf as Record<string, unknown> | undefined
  const cipher = record.cipher as Record<string, unknown> | undefined
  return (
    kdf?.algorithm === "PBKDF2" &&
    kdf?.hash === "SHA-256" &&
    typeof kdf?.salt === "string" &&
    typeof kdf?.iterations === "number" &&
    Number.isInteger(kdf.iterations) &&
    kdf.iterations >= MIN_PBKDF2_ITERATIONS &&
    kdf.iterations <= MAX_PBKDF2_ITERATIONS &&
    cipher?.algorithm === "AES-GCM" &&
    typeof cipher?.iv === "string" &&
    typeof cipher?.data === "string"
  )
}

function isBackupPayload(value: unknown): value is VaultBackupPayload {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.vaultLabel === "string" &&
    typeof record.exportedAt === "string" &&
    Array.isArray(record.folders) &&
    Array.isArray(record.logins) &&
    Array.isArray(record.notes)
  )
}

/** Decrypts and verifies a Keyward encrypted vault backup in memory. */
export async function decryptVaultBackup(
  raw: unknown,
  passphrase: string,
): Promise<VaultBackupPayload> {
  if (!isEncryptedBackup(raw)) {
    throw new Error("Not a valid Keyward encrypted backup")
  }
  const salt = fromBase64(raw.kdf.salt)
  const iv = fromBase64(raw.cipher.iv)
  const ciphertext = fromBase64(raw.cipher.data)
  const key = await deriveAesKey(passphrase, salt, raw.kdf.iterations, [
    "decrypt",
  ])
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext,
  )
  const parsed: unknown = JSON.parse(new TextDecoder().decode(decrypted))
  if (!isBackupPayload(parsed)) {
    throw new Error("Encrypted backup payload is malformed")
  }
  return parsed
}

/** Verifies passphrase and integrity of an encrypted backup without returning secrets. */
export async function verifyVaultBackup(
  raw: unknown,
  passphrase: string,
): Promise<BackupVerificationSummary> {
  const payload = await decryptVaultBackup(raw, passphrase)
  return {
    vaultLabel: payload.vaultLabel,
    exportedAt: payload.exportedAt,
    folderCount: payload.folders.length,
    loginCount: payload.logins.length,
    noteCount: payload.notes.length,
  }
}
