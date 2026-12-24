import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import {
  bigIntToBytes,
  bytesToBigInt,
  concat,
  fromUtf8,
  randomBytes,
  utf8,
} from "@/lib/bytes"
import type { HelperMessage } from "@/lib/providers/apple/helper-port"
import {
  Cmd,
  decodePake,
  encodePake,
  QueryStatus,
} from "@/lib/providers/apple/protocol"
import { BinaryCodec } from "@/lib/providers/apple/srp"
import { serverHandshake } from "@/lib/providers/apple/test-support"
import type { ExtensionHarness } from "./harness"

/** The code the helper would show on the Mac. */
export const PAIRING_CODE = "123456"
/** The host the extension connects to, which `scripts/setup.sh` registers on a Mac. */
const HOST_NAME = "keyward.passwords"
const IV_LENGTH = 16
const LENGTH_BYTES = 4

/** A login kept in Passwords; `code` is its current verification code, for one that has any. */
export interface SavedLogin {
  username: string
  site: string
  /** The further websites the login is saved for. */
  alsoFor?: string[]
  password: string
  code?: string
}

const codec = new BinaryCodec(true)

function isForSite(login: SavedLogin, host: unknown): boolean {
  return (
    typeof host === "string" &&
    [login.site, ...(login.alsoFor ?? [])].some(
      (site) => host === site || host.endsWith(`.${site}`),
    )
  )
}

/** Encrypts and decrypts queries on the helper's side, whose layout mirrors `SecureSession`'s. */
class HelperSide {
  private constructor(private readonly key: CryptoKey) {}

  static async create(sessionKey: Uint8Array): Promise<HelperSide> {
    const rawKey = sessionKey.slice(0, 16)
    return new HelperSide(
      await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, [
        "encrypt",
        "decrypt",
      ]),
    )
  }

  async open(sealed: string): Promise<Record<string, unknown>> {
    const data = codec.decode(sealed)
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: data.slice(-IV_LENGTH) },
      this.key,
      data.slice(0, -IV_LENGTH),
    )
    return JSON.parse(fromUtf8(new Uint8Array(plain)))
  }

  async seal(reply: object): Promise<string> {
    const iv = randomBytes(IV_LENGTH)
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      this.key,
      utf8(JSON.stringify(reply)),
    )
    return codec.encode(concat(iv, new Uint8Array(sealed)))
  }
}

/**
 * Stands in for the helper that comes with macOS. Chrome starts its host as it starts the real one,
 * and the host only passes messages on to this process, so pairing, encryption and every query go
 * through the extension's own code.
 */
export class MockPasswordsHelper {
  logins: SavedLogin[] = []
  /** The commands of the queries it got, oldest first. */
  readonly queries: number[] = []
  /** Settles once the user confirms the reads of passwords and codes, as with Touch ID. */
  private confirmation: Promise<void> = Promise.resolve()
  private readonly sockets = new Set<net.Socket>()
  private readonly server = net.createServer((socket) => this.serve(socket))

  /** Registers the host for the extension. Do so before the settings turn Passwords on. */
  static async install(
    extension: ExtensionHarness,
  ): Promise<MockPasswordsHelper> {
    const helper = new MockPasswordsHelper()
    await once(helper.server.listen(0, "127.0.0.1"), "listening")
    const address = helper.server.address()
    if (!address || typeof address === "string")
      throw new Error("Expected a local TCP address")
    const folder = path.join(extension.profileDir, "NativeMessagingHosts")
    fs.mkdirSync(folder, { recursive: true })
    const relay = path.join(folder, "relay.cjs")
    fs.writeFileSync(
      relay,
      `const socket = require("node:net").connect(${address.port}, "127.0.0.1")
process.stdin.pipe(socket)
socket.pipe(process.stdout)
process.stdin.on("end", () => process.exit())
socket.on("close", () => process.exit())
socket.on("error", () => process.exit())
`,
    )
    const host = path.join(folder, "host.sh")
    fs.writeFileSync(
      host,
      `#!/bin/sh\nexec "${process.execPath}" "${relay}"\n`,
      { mode: 0o755 },
    )
    fs.writeFileSync(
      path.join(folder, `${HOST_NAME}.json`),
      JSON.stringify({
        name: HOST_NAME,
        description: "Stands in for the Passwords helper",
        path: host,
        type: "stdio",
        allowed_origins: [extension.extensionUrl("")],
      }),
    )
    return helper
  }

  /** Leaves the reads of passwords and codes unanswered until the returned function is called. */
  holdReads(): () => void {
    let confirm = () => {}
    this.confirmation = new Promise((resolve) => {
      confirm = resolve
    })
    return confirm
  }

  close(): void {
    for (const socket of this.sockets) socket.destroy()
    this.server.close()
  }

  /** Reads Chrome's native messages from a host, each a JSON text after its length. */
  private serve(socket: net.Socket): void {
    this.sockets.add(socket)
    socket.on("close", () => this.sockets.delete(socket))
    socket.on("error", () => {})
    const connection = new Connection(this)
    let received = Buffer.alloc(0)
    socket.on("data", (chunk: Buffer) => {
      received = Buffer.concat([received, chunk])
      while (received.length >= LENGTH_BYTES) {
        const end = LENGTH_BYTES + received.readUInt32LE(0)
        if (received.length < end) return
        const text = received.toString("utf8", LENGTH_BYTES, end)
        received = received.subarray(end)
        void connection.answer(JSON.parse(text)).then((reply) => {
          if (reply && !socket.destroyed) socket.write(framed(reply))
        })
      }
    })
  }

  async answerQuery(
    cmd: number,
    query: Record<string, unknown>,
  ): Promise<object> {
    this.queries.push(cmd)
    if (cmd === Cmd.SetPasswordForLoginNameAndUrl) {
      this.save(query)
      return { STATUS: QueryStatus.Success }
    }
    const reads =
      cmd === Cmd.GetPasswordForLoginName || cmd === Cmd.DidFillOneTimeCode
    if (reads) await this.confirmation
    const entries = this.entriesFor(cmd, query)
    return entries.length
      ? { STATUS: QueryStatus.Success, Entries: entries }
      : { STATUS: QueryStatus.NoResults }
  }

  private entriesFor(cmd: number, query: Record<string, unknown>): object[] {
    if (cmd === Cmd.GetOneTimeCodes || cmd === Cmd.DidFillOneTimeCode) {
      const [frameUrl] = Array.isArray(query.frameURLs) ? query.frameURLs : []
      const { hostname } = new URL(String(frameUrl))
      return this.logins
        .filter((login) => login.code && isForSite(login, hostname))
        .map(({ username, site, code }) => ({
          username,
          domain: site,
          source: "totp",
          ...(cmd === Cmd.DidFillOneTimeCode ? { code } : {}),
        }))
    }
    const readsPassword = cmd === Cmd.GetPasswordForLoginName
    return this.logins
      .filter(
        (login) =>
          isForSite(login, query.URL) &&
          (!readsPassword || login.username === query.USR),
      )
      .map(({ username, site, alsoFor = [], password }) => ({
        USR: username,
        PWD: readsPassword ? password : "Not Included",
        sites: [site, ...alsoFor],
      }))
  }

  /** Changes the login the fields name, or adds one; the user is taken to confirm at once. */
  private save({ URL, USR, NURL, NUSR, NPWD }: Record<string, unknown>): void {
    const saved = this.logins.find(
      ({ site, username }) =>
        site === (URL || NURL) && username === (USR || NUSR),
    )
    const change = { username: String(NUSR), password: String(NPWD) }
    if (saved) Object.assign(saved, change)
    else this.logins.push({ site: String(NURL), ...change })
  }
}

/** One start of the host, which pairs on its own. */
class Connection {
  private handshake: Awaited<ReturnType<typeof serverHandshake>> | null = null
  private side: HelperSide | null = null

  constructor(private readonly helper: MockPasswordsHelper) {}

  async answer(message: HelperMessage): Promise<HelperMessage | null> {
    if (message.cmd === Cmd.Hello)
      return {
        cmd: Cmd.Hello,
        capabilities: {
          shouldUseBase64: true,
          secretSessionVersion: 1,
          canFillOneTimeCodes: true,
        },
      }
    if (message.cmd === Cmd.Handshake) {
      const { PAKE } = JSON.parse(String(message.msg))
      const reply = await this.pair(decodePake(PAKE))
      return { cmd: Cmd.Handshake, payload: { PAKE: encodePake(reply) } }
    }
    if (message.cmd === Cmd.SiteStatus)
      return { ...message, payload: "UnknownPage" }
    if (typeof message.payload !== "string" || !this.side) return null
    const { TID, SDATA } = JSON.parse(JSON.parse(message.payload).SMSG)
    const query = await this.side.open(SDATA)
    const reply = await this.helper.answerQuery(message.cmd, query)
    const isSave = message.cmd === Cmd.SetPasswordForLoginNameAndUrl
    return {
      cmd: isSave ? Cmd.GetLoginNamesForUrl : message.cmd,
      tabId: message.tabId,
      frameId: message.frameId,
      payload: { SMSG: { TID, SDATA: await this.side.seal(reply) } },
    }
  }

  private async pair(pake: Record<string, unknown>): Promise<object> {
    const TID = String(pake.TID)
    if (!this.handshake || pake.MSG === 0) {
      const A = bytesToBigInt(codec.decode(String(pake.A)))
      this.handshake = await serverHandshake(TID, PAIRING_CODE, A)
      const { salt, B } = this.handshake
      return {
        TID,
        MSG: 1,
        s: codec.encode(salt),
        B: codec.encode(bigIntToBytes(B)),
      }
    }
    const { K, expectedM, serverProof } = this.handshake
    if (pake.M !== codec.encode(expectedM)) return { TID, MSG: 3, ErrCode: 1 }
    this.side = await HelperSide.create(K)
    return { TID, MSG: 3, ErrCode: 0, HAMK: codec.encode(serverProof) }
  }
}

function framed(message: HelperMessage): Buffer {
  const body = Buffer.from(JSON.stringify(message))
  const length = Buffer.alloc(LENGTH_BYTES)
  length.writeUInt32LE(body.length)
  return Buffer.concat([length, body])
}
