import { describe, expect, it, vi } from "vitest"
import type { PasskeyAssertionOutcome } from "@/lib/passkeys/passkey-assertion"
import { askForUnlockPasskey } from "./passkey-unlock"

const assertion = vi.hoisted(() => ({
  outcome: null as PasskeyAssertionOutcome | null,
}))

vi.mock("@/lib/passkeys/passkey-assertion", () => ({
  requestPasskeyAssertion: async () => assertion.outcome,
}))

const REQUEST = { rpId: "vault.bitwarden.com", credentialIds: ["credential"] }

describe("askForUnlockPasskey", () => {
  it("reports a passkey request the browser failed with a translatable code", async () => {
    assertion.outcome = {
      kind: "failed",
      message: "The operation is insecure.",
    }
    await expect(askForUnlockPasskey(REQUEST)).rejects.toMatchObject({
      code: "bitwarden.signInFailed",
    })
  })

  it("answers null when the user closed the passkey dialog", async () => {
    assertion.outcome = { kind: "cancelled" }
    expect(await askForUnlockPasskey(REQUEST)).toBeNull()
  })
})
