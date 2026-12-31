import { describe, expect, it } from "vitest"
import { concat, fromUtf8, randomBytes, utf8 } from "@/lib/bytes"
import { expectErrorCode } from "@/lib/test-support"
import { SecureSession } from "./protocol"
import { BinaryCodec, SrpClient, verifyServerProof } from "./srp"
import { serverHandshake } from "./test-support"

describe("SrpClient", () => {
  it("derives the helper's session key and proofs from the right code", async () => {
    const client = new SrpClient(new BinaryCodec(false))
    const server = await serverHandshake(
      client.username,
      "123456",
      client.publicKey,
    )

    const result = await client.computeProof(server.salt, server.B, "123456")

    expect(result.sessionKey.toHex()).toBe(server.K.toHex())
    expect(result.proof.toHex()).toBe(server.expectedM.toHex())
    expect(verifyServerProof(result, server.serverProof)).toBe(true)
  })

  it("produces a proof the helper rejects when the code is wrong", async () => {
    const client = new SrpClient(new BinaryCodec(true))
    const server = await serverHandshake(
      client.username,
      "123456",
      client.publicKey,
    )

    const result = await client.computeProof(server.salt, server.B, "654321")

    expect(result.proof.toHex()).not.toBe(server.expectedM.toHex())
    expect(result.sessionKey.toHex()).not.toBe(server.K.toHex())
  })

  it("refuses a server key that would make the session key known", async () => {
    const client = new SrpClient(new BinaryCodec(false))
    await expectErrorCode(
      client.computeProof(randomBytes(16), 0n, "123456"),
      "apple.protocol",
    )
  })

  it("encodes the identity as 0x-prefixed hex or base64", () => {
    expect(new SrpClient(new BinaryCodec(false)).username).toMatch(
      /^0x[0-9a-f]+$/,
    )
    expect(new SrpClient(new BinaryCodec(true)).username).toMatch(
      /^[A-Za-z0-9+/]+=*$/,
    )
  })
})

describe("SecureSession", () => {
  async function helperKey(sessionKey: Uint8Array) {
    return crypto.subtle.importKey(
      "raw",
      sessionKey.slice(0, 16),
      "AES-GCM",
      false,
      ["encrypt", "decrypt"],
    )
  }

  it("sends ciphertext, tag, IV and reads IV, ciphertext, tag", async () => {
    const codec = new BinaryCodec(false)
    const sessionKey = randomBytes(32)
    const session = await SecureSession.create("0x0abc", codec, sessionKey)
    const key = await helperKey(sessionKey)

    const outgoing = JSON.parse(
      await session.seal({ ACT: 5, URL: "example.com" }),
    )
    expect(outgoing.TID).toBe("0x0abc")
    const sent = codec.decode(outgoing.SDATA)
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sent.slice(-16) },
      key,
      sent.slice(0, -16),
    )
    expect(JSON.parse(fromUtf8(new Uint8Array(plain)))).toEqual({
      ACT: 5,
      URL: "example.com",
    })

    const iv = randomBytes(16)
    const reply = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        utf8('{"STATUS":3}'),
      ),
    )
    // The helper may pad the session ID differently and may send SMSG as an object.
    const opened = await session.open({
      TID: "0x00abc",
      SDATA: codec.encode(concat(iv, reply), false),
    })
    expect(opened).toEqual({ STATUS: 3 })
  })

  it("rejects replies addressed to another session", async () => {
    const codec = new BinaryCodec(true)
    const session = await SecureSession.create(
      codec.encode(Uint8Array.of(1)),
      codec,
      randomBytes(32),
    )
    await expect(
      session.open(
        JSON.stringify({ TID: codec.encode(Uint8Array.of(2)), SDATA: "AAAA" }),
      ),
    ).rejects.toMatchObject({
      code: "apple.protocol",
      message: expect.stringContaining("another session"),
    })
  })
})
