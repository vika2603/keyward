import { describe, expect, it } from "vitest"
import { RECORD_FIELDS, RECORD_KINDS, RECORD_TYPES } from "@/lib/vault-record"
import {
  decryptArchived,
  decryptNote,
  decryptRecord,
  decryptTrashed,
  loginCiphers,
  noteCiphers,
} from "./decrypt"
import { noteDetailsOf } from "./item-details"
import { noteChanges, noteSummaryOf, refuseEdit } from "./item-helpers"
import { VaultKeys } from "./keys"
import {
  cloneCipherRequest,
  itemUpdateRequest,
  newNoteRequest,
} from "./requests"
import { sdk, testVaultCrypto } from "./test-sdk"

describe("structured Bitwarden ciphers", () => {
  const keys = VaultKeys.fromProfile(
    testVaultCrypto,
    sdk.make_user_key_aes256_cbc_hmac(),
    {},
  )
  const groups = { folders: [], collections: [], organizations: [] }
  const vault = { keys, groups }
  for (const kind of RECORD_KINDS) {
    const values = Object.fromEntries(
      RECORD_FIELDS[kind].map((k) => [k, `sample-${k}`]),
    )
    const record = { kind, values }
    const form = { name: "Work", text: "", customFields: [], record }
    const cipher = { ...newNoteRequest(form, keys, "user"), Id: "item" }
    it(`keeps every ${kind} field encrypted across edits, moves and copies`, async () => {
      expect(cipher).toHaveProperty("type", RECORD_TYPES[kind])
      expect(cipher).not.toHaveProperty("secureNote")
      expect(JSON.stringify(cipher)).not.toContain("sample-")
      expect(decryptRecord(cipher, keys)).toEqual(record)
      expect(noteCiphers({ Ciphers: [cipher] })).toEqual([cipher])
      expect(loginCiphers({ Ciphers: [cipher] })).toEqual([])
      const note = decryptNote(cipher, keys)
      expect(noteSummaryOf(note).recordKind).toBe(kind)
      expect(JSON.stringify(note)).not.toContain("sample-")
      expect(decryptArchived(cipher, keys).recordKind).toBe(kind)
      expect(decryptTrashed(cipher, keys).recordKind).toBe(kind)
      expect(noteDetailsOf(vault, note, cipher).record).toEqual(record)
      const moved = await itemUpdateRequest(
        cipher,
        { folderId: "folder" },
        keys,
        "user",
      )
      expect(moved[kind]).toEqual((cipher as Record<string, unknown>)[kind])
      const clone = cloneCipherRequest(moved, keys, "user", "Copy")
      expect(decryptRecord(clone, keys)).toEqual(record)
      expect(clone[kind]).not.toEqual(moved[kind])
      const next = {
        ...record,
        values: { ...values, [RECORD_FIELDS[kind][0]]: "edited" },
      }
      const change = noteChanges(form, { ...form, record: next }, groups)
      const updated = await itemUpdateRequest(clone, change, keys, "user")
      expect(decryptRecord(updated, keys)).toEqual(next)
      expect(() =>
        noteChanges(form, { ...form, record: undefined }, groups),
      ).toThrow()
    })
    it(`withholds ${kind} for restricted and unconfirmed items`, () => {
      for (const restriction of [{ Reprompt: 1 }, { ViewPassword: false }]) {
        const restricted = { ...cipher, ...restriction }
        const item = decryptNote(restricted, keys)
        const details = noteDetailsOf(vault, item, restricted)
        expect(details.withheld).toBe(true)
        expect(details.record).toBeUndefined()
        expect(() => refuseEdit(item, restricted)).toThrow()
      }
    })
  }
})
