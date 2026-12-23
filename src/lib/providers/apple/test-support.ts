import {
  bigIntToBytes,
  bytesToBigInt,
  randomBytes,
  sha256,
  utf8,
} from "@/lib/bytes"
import { modPow, SRP_GROUP } from "./srp"

const { N, g, length } = SRP_GROUP

/** The helper's side of the handshake, written from RFC 5054 and RFC 2945. */
export async function serverHandshake(
  username: string,
  pin: string,
  A: bigint,
) {
  const salt = randomBytes(16)
  const x = bytesToBigInt(
    await sha256(salt, await sha256(utf8(`${username}:${pin}`))),
  )
  const v = modPow(g, x, N)
  const k = bytesToBigInt(
    await sha256(bigIntToBytes(N), bigIntToBytes(g, length)),
  )
  const b = bytesToBigInt(randomBytes(32))
  const B = (k * v + modPow(g, b, N)) % N
  const u = bytesToBigInt(
    await sha256(bigIntToBytes(A, length), bigIntToBytes(B, length)),
  )
  const S = modPow(A * modPow(v, u, N), b, N)
  const K = await sha256(bigIntToBytes(S))
  const hN = await sha256(bigIntToBytes(N))
  const hg = await sha256(bigIntToBytes(g, length))
  const expectedM = await sha256(
    hN.map((byte, index) => byte ^ (hg[index] as number)),
    await sha256(utf8(username)),
    salt,
    bigIntToBytes(A),
    bigIntToBytes(B),
    K,
  )
  const serverProof = await sha256(bigIntToBytes(A), expectedM, K)
  return { salt, B, K, expectedM, serverProof }
}
