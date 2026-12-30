import { VaultError } from "../types"
import type { KdfConfig } from "./crypto"
import type { ServerUrls } from "./server"
import {
  ApiError,
  BitwardenTransport,
  CLIENT_ID,
  DEVICE_TYPE_CHROME_EXTENSION,
  objectAt,
  valueAt,
} from "./transport"

export { ApiError, listOf, NetworkError, objectAt, valueAt } from "./transport"

const NEW_DEVICE_VERIFICATION_REQUIRED = "new device verification required"

export interface Device {
  identifier: string
  name: string
}

export type TokenResult =
  | { kind: "token"; body: Record<string, unknown> }
  | {
      kind: "twoFactor"
      providers: number[]
      /** What each provider needs, by its number as text, such as a security key's challenge. */
      providerData: Record<string, unknown>
    }
  /** The server wants a code mailed to the account before it trusts a new device. */
  | { kind: "deviceVerification" }

export type SecondFactor =
  | { kind: "twoFactor"; provider: number; token: string }
  | { kind: "deviceVerification"; code: string }

function cipherPath(id: string, action = "") {
  return `/ciphers/${encodeURIComponent(id)}${action}` as const
}

export class BitwardenApi {
  private readonly http: BitwardenTransport

  constructor(urls: ServerUrls, parentId?: number) {
    this.http = new BitwardenTransport(urls, parentId)
  }

  /** KDF settings and salt of an account, asked before the password is sent. */
  async prelogin(
    email: string,
  ): Promise<{ kdf: KdfConfig; salt: string | null }> {
    const init = {
      method: "POST" as const,
      body: { email },
      headers: { "Content-Type": "application/json" },
    }
    const json = await this.http.sendJsonIfOk(
      "identity",
      "/accounts/prelogin/password",
      init,
    )
    if (json) {
      const salt = valueAt(json, "Salt")
      return {
        kdf: kdfConfigOf(objectAt(json, "KdfSettings")),
        salt: typeof salt === "string" ? salt : null,
      }
    }
    // Servers that predate the endpoint above, including Vaultwarden, only have this one.
    const legacy = await this.http.sendJson(
      "identity",
      "/accounts/prelogin",
      init,
    )
    return { kdf: legacyKdfConfigOf(legacy), salt: null }
  }

  /**
   * A challenge for signing in with a passkey and the token that carries it to the token request.
   * The options ask for a discoverable credential, so no email address is needed.
   */
  async passkeyAssertionOptions(): Promise<{
    options: Record<string, unknown>
    token: string
  }> {
    const body = await this.http.sendJson(
      "identity",
      "/accounts/webauthn/assertion-options",
    )
    const options = objectAt(body, "options")
    const token = valueAt(body, "token")
    if (!options || typeof token !== "string")
      throw new VaultError(
        "The server sent no passkey challenge",
        "bitwarden.signInFailed",
      )
    return { options, token }
  }

  /** Signs in with a passkey assertion; `deviceResponse` is the assertion as the server reads it. */
  async passkeyToken(
    token: string,
    deviceResponse: string,
    device: Device,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("identity", "/connect/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "webauthn",
        token,
        deviceResponse,
        scope: "api offline_access",
        client_id: CLIENT_ID,
        deviceType: String(DEVICE_TYPE_CHROME_EXTENSION),
        deviceIdentifier: device.identifier,
        deviceName: device.name,
      }),
    })
  }

  async passwordToken(
    login: { email: string; passwordHash: string },
    device: Device,
    second?: SecondFactor,
  ): Promise<TokenResult> {
    const form = new URLSearchParams({
      grant_type: "password",
      username: login.email,
      password: login.passwordHash,
      scope: "api offline_access",
      client_id: CLIENT_ID,
      deviceType: String(DEVICE_TYPE_CHROME_EXTENSION),
      deviceIdentifier: device.identifier,
      deviceName: device.name,
    })
    if (second?.kind === "twoFactor") {
      form.set("twoFactorToken", second.token)
      form.set("twoFactorProvider", String(second.provider))
      form.set("twoFactorRemember", "0")
    } else if (second?.kind === "deviceVerification") {
      form.set("newDeviceOtp", second.code)
    }
    try {
      const body = await this.http.sendJson("identity", "/connect/token", {
        method: "POST",
        body: form,
        headers: {
          "Auth-Email": base64Url(login.email),
        },
      })
      return { kind: "token", body }
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 400) throw error
      const { body } = error
      const providers = objectAt(body, "TwoFactorProviders2")
      if (providers && Object.keys(providers).length) {
        return {
          kind: "twoFactor",
          providers: Object.keys(providers).map(Number),
          providerData: providers,
        }
      }
      const message = valueAt(objectAt(body, "ErrorModel"), "Message")
      if (
        typeof message === "string" &&
        message.toLowerCase() === NEW_DEVICE_VERIFICATION_REQUIRED
      ) {
        return { kind: "deviceVerification" }
      }
      throw error
    }
  }

  refreshToken(
    refreshToken: string,
    parentId?: number,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson(
      "identity",
      "/connect/token",
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: CLIENT_ID,
          refresh_token: refreshToken,
        }),
      },
      parentId,
    )
  }

  /** Asks the server to email a sign-in code; only needed for the email method. */
  sendEmailCode(
    login: { email: string; passwordHash: string },
    device: Device,
  ): Promise<void> {
    return this.http.sendVoid("api", "/two-factor/send-email-login", {
      method: "POST",
      body: {
        email: login.email,
        masterPasswordHash: login.passwordHash,
        deviceIdentifier: device.identifier,
        authRequestId: null,
      },
    })
  }

  sync(
    accessToken: string,
    parentId?: number,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", "/sync", { accessToken }, parentId)
  }

  /** Lightweight revision timestamp for checking whether the vault changed before doing a full sync. */
  async revisionDate(
    accessToken: string,
    parentId?: number,
  ): Promise<number | null> {
    const raw = (
      await this.http.sendText(
        "api",
        "/accounts/revision-date",
        { accessToken },
        parentId,
      )
    ).trim()
    if (!raw || raw === "null") return null
    const parsed = Number(raw.replace(/^"|"$/g, ""))
    if (Number.isFinite(parsed) && parsed > 0) return parsed
    const date = Date.parse(raw.replace(/^"|"$/g, ""))
    return Number.isNaN(date) ? null : date
  }

  createCipher(
    accessToken: string,
    cipher: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", "/ciphers", {
      method: "POST",
      accessToken,
      body: cipher,
    })
  }

  /** Creates a cipher owned by an organization and assigned to one or more collections. */
  createOrganizationCipher(
    accessToken: string,
    cipher: Record<string, unknown>,
    collectionIds: string[],
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", "/ciphers/create", {
      method: "POST",
      accessToken,
      body: { cipher, collectionIds },
    })
  }

  cipherDetails(
    accessToken: string,
    id: string,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id, "/details"), {
      accessToken,
    })
  }

  updateCipherCollections(
    accessToken: string,
    id: string,
    collectionIds: string[],
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id, "/collections"), {
      method: "PUT",
      accessToken,
      body: { collectionIds },
    })
  }

  updateCipher(
    accessToken: string,
    id: string,
    cipher: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id), {
      method: "PUT",
      accessToken,
      body: cipher,
    })
  }

  /**
   * Sets the parts of an item that belong to the user rather than to the item: its folder and
   * whether it is a favorite. Read-only items of an organization take these too.
   */
  updateCipherPartial(
    accessToken: string,
    id: string,
    change: { folderId: string | null; favorite: boolean },
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id, "/partial"), {
      method: "PUT",
      accessToken,
      body: change,
    })
  }

  /** Takes an item out of the trash. */
  restoreCipher(
    accessToken: string,
    id: string,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id, "/restore"), {
      method: "PUT",
      accessToken,
    })
  }

  /** Deletes an item for good; the server answers without a body. */
  deleteCipher(accessToken: string, id: string): Promise<void> {
    return this.http.sendVoid("api", cipherPath(id), {
      method: "DELETE",
      accessToken,
    })
  }

  /** Moves an item to the trash; the server answers without a body. */
  trashCipher(accessToken: string, id: string): Promise<void> {
    return this.http.sendVoid("api", cipherPath(id, "/delete"), {
      method: "PUT",
      accessToken,
    })
  }

  /** Moves an item to the archive. */
  archiveCipher(
    accessToken: string,
    id: string,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id, "/archive"), {
      method: "PUT",
      accessToken,
    })
  }

  /** Restores an item from the archive back to the active vault. */
  unarchiveCipher(
    accessToken: string,
    id: string,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", cipherPath(id, "/unarchive"), {
      method: "PUT",
      accessToken,
    })
  }

  createFolder(
    accessToken: string,
    name: string,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", "/folders", {
      method: "POST",
      accessToken,
      body: { name },
    })
  }

  updateFolder(
    accessToken: string,
    id: string,
    name: string,
  ): Promise<Record<string, unknown>> {
    return this.http.sendJson("api", `/folders/${encodeURIComponent(id)}`, {
      method: "PUT",
      accessToken,
      body: { name },
    })
  }

  deleteFolder(accessToken: string, id: string): Promise<void> {
    return this.http.sendVoid("api", `/folders/${encodeURIComponent(id)}`, {
      method: "DELETE",
      accessToken,
    })
  }
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined
}

/** KDF settings as the newer responses nest them: `KdfType`, `Iterations`, `Memory`, `Parallelism`. */
export function kdfConfigOf(settings: unknown): KdfConfig {
  return {
    type: Number(valueAt(settings, "KdfType")),
    iterations: Number(valueAt(settings, "Iterations")),
    memory: optionalNumber(valueAt(settings, "Memory")),
    parallelism: optionalNumber(valueAt(settings, "Parallelism")),
  }
}

/** KDF settings as older responses spread them over `Kdf`, `KdfIterations` and the like. */
export function legacyKdfConfigOf(body: unknown): KdfConfig {
  return {
    type: Number(valueAt(body, "Kdf")),
    iterations: Number(valueAt(body, "KdfIterations")),
    memory: optionalNumber(valueAt(body, "KdfMemory")),
    parallelism: optionalNumber(valueAt(body, "KdfParallelism")),
  }
}

function base64Url(text: string): string {
  return new TextEncoder()
    .encode(text)
    .toBase64({ alphabet: "base64url", omitPadding: true })
}
