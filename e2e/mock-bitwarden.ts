import http from "node:http"
import { createRequire } from "node:module"
import type { PureCrypto } from "@bitwarden/sdk-internal"
import type { StoredPasskey } from "@/lib/passkeys/types"
import {
  KdfType,
  masterKeySalt,
  masterPasswordHash,
  pureCryptoAdapter,
  stretchKey,
} from "@/lib/providers/bitwarden/crypto"
import { listenOnLoopback } from "./local-server"

const sdk = createRequire(import.meta.url)(
  "@bitwarden/sdk-internal/node/bitwarden_wasm_internal.js",
).PureCrypto as typeof PureCrypto
const vaultCrypto = pureCryptoAdapter(sdk)

/** Makes an encrypted test organization that the extension can unlock with the account. */
export function mockOrganization(
  userKey: Uint8Array,
  id: string,
  name: string,
) {
  const privateKey = sdk.rsa_generate_keypair()
  const key = sdk.make_user_key_aes256_cbc_hmac()
  return {
    privateKey: sdk.wrap_decapsulation_key(privateKey, userKey),
    organization: {
      Id: id,
      Name: name,
      Key: sdk.encapsulate_key_unsigned(
        key,
        sdk.rsa_extract_public_key(privateKey),
      ),
    },
    encrypt: (text: string) => sdk.symmetric_encrypt_string(text, key),
  }
}

export interface MockBitwardenState {
  privateKey?: string
  ciphers: Record<string, unknown>[]
  folders: { Id: string; Name: string }[]
  collections: { Id: string; OrganizationId: string; Name: string }[]
  organizations: { Id: string; Name: string; Key: string }[]
  equivalentDomains: string[][]
  revisionDate: number
  syncCount: number
  revisionDateChecks: number
  /**
   * The origins of the passkeys the server received for signing in or as a second step, from their
   * client data.
   */
  passkeyOrigins: string[]
}

/**
 * How the server fails a request: `500` answers with a server error, `reset` drops the connection
 * without an answer, `hang` never answers until the test resets or closes the server, and `delay`
 * handles the request as usual after `delayMs`. `hangAfterCreate` stores a cipher but holds the reply.
 */
export type MockFailureKind =
  | "500"
  | "reset"
  | "hang"
  | "delay"
  | "hangAfterCreate"

/** A request the server fails instead of handling it, or handles late. */
export interface MockFailure {
  /** The HTTP method, such as `POST`. */
  method: string
  /** The request's path, such as `/api/ciphers`. */
  path: string
  kind: MockFailureKind
  /** How long a `delay` holds the request before handling it. */
  delayMs?: number
}

/** A passkey the account set up for signing in and unlocking, as the test made it. */
export interface MockSignInPasskey {
  /** The credential ID in base64url, as the browser's `credential.id`. */
  credentialId: string
  /** The passkey's PRF output for Bitwarden's sign-in salt. */
  prfOutput: Uint8Array<ArrayBuffer>
}

export interface MockBitwardenServer {
  url: string
  email: string
  masterPassword: string
  userId: string
  userKey: Uint8Array
  wrappedUserKey: string
  encrypt: (text: string) => string | null
  decrypt: (value: unknown) => string
  encryptPasskey: (passkey: StoredPasskey) => Record<string, unknown>
  /** Sets up a passkey to sign in with; the assertion options name `localhost` as the relying party. */
  registerSignInPasskey: (passkey: MockSignInPasskey) => Promise<void>
  /**
   * Keeps the web vault page at `/` loading until the returned function is called, so a test can
   * prepare the window Keyward opens before Keyward asks it for a passkey.
   */
  holdVaultPage: () => () => void
  /**
   * Makes the master password sign-in ask for a passkey or security key as its second step, with
   * relying party `localhost`. Any key is accepted, since the signature is not checked. Cleared by
   * `reset`.
   */
  requireSecurityKey: () => void
  /**
   * Fails the next request with the failure's method and path instead of handling it; each call
   * fails one more such request. Cleared by `reset`, which also ends the requests left hanging.
   */
  failNext: (failure: MockFailure) => void
  /** Adds a login as another device would, so that only the next sync brings it. */
  addLogin: (login: { username: string; password: string; uri: string }) => void
  state: MockBitwardenState
  reset: (seed?: {
    privateKey?: string
    organizations?: MockBitwardenState["organizations"]
    collections?: MockBitwardenState["collections"]
    ciphers?: Record<string, unknown>[]
    folders?: { Id: string; Name: string }[]
    equivalentDomains?: string[][]
  }) => void
  close: () => Promise<void>
}

interface LoginSeed {
  id: string
  name?: string
  username: string
  password: string
  uri?: string
  match?: number
  reprompt?: number
  totp?: string
  favorite?: boolean
  folderId?: string
  organizationId?: string
  collectionIds?: string[]
  fields?: { name: string; value: string; type?: number }[]
  notes?: string
  passkeys?: Record<string, unknown>[]
}

/** The same encrypted record shape used by full sync and by single-login fixtures. */
export function loginCipher(
  { encrypt }: Pick<MockBitwardenServer, "encrypt">,
  login: LoginSeed,
) {
  return {
    Id: login.id,
    Type: 1,
    Edit: true,
    Reprompt: login.reprompt ?? 0,
    ...(login.favorite !== undefined && { Favorite: login.favorite }),
    ...(login.folderId && { FolderId: login.folderId }),
    ...(login.organizationId && { OrganizationId: login.organizationId }),
    ...(login.collectionIds && { CollectionIds: login.collectionIds }),
    Name: encrypt(login.name ?? login.username),
    ...(login.notes !== undefined && { Notes: encrypt(login.notes) }),
    ...(login.fields && {
      Fields: login.fields.map((field) => ({
        Type: field.type ?? 0,
        Name: encrypt(field.name),
        Value: encrypt(field.value),
        LinkedId: null,
      })),
    }),
    Login: {
      Username: encrypt(login.username),
      Password: encrypt(login.password),
      ...(login.totp && { Totp: encrypt(login.totp) }),
      Uris:
        login.uri === undefined
          ? []
          : [{ Uri: encrypt(login.uri), Match: login.match ?? null }],
      ...(login.passkeys && { Fido2Credentials: login.passkeys }),
    },
  }
}

export function resetWithLogin(server: MockBitwardenServer, login: LoginSeed) {
  server.reset({ ciphers: [loginCipher(server, login)] })
}

function newChallenge(): string {
  return crypto
    .getRandomValues(new Uint8Array(16))
    .toBase64({ alphabet: "base64url", omitPadding: true })
}

/** Client data in base64url, parsed; empty when it is not JSON. */
function clientDataOf(encoded: unknown): Record<string, unknown> {
  try {
    return JSON.parse(
      new TextDecoder().decode(
        Uint8Array.fromBase64(String(encoded), { alphabet: "base64url" }),
      ),
    )
  } catch {
    return {}
  }
}

function makeJwt(userId: string, email: string): string {
  const header = new TextEncoder()
    .encode(JSON.stringify({ alg: "none", typ: "JWT" }))
    .toBase64({ alphabet: "base64url", omitPadding: true })
  const payload = new TextEncoder()
    .encode(JSON.stringify({ sub: userId, email }))
    .toBase64({ alphabet: "base64url", omitPadding: true })
  return `${header}.${payload}.mock`
}

async function readBody(request: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString("utf8")
}

function toPascalCipher(
  id: string,
  body: Record<string, unknown>,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const now = new Date().toISOString()
  const login = body.login as Record<string, unknown> | undefined
  const secureNote = body.secureNote as Record<string, unknown> | undefined
  const fields = Array.isArray(body.fields)
    ? (body.fields as Record<string, unknown>[]).map((field) => ({
        Type: field.type,
        Name: field.name,
        Value: field.value,
        LinkedId: field.linkedId ?? null,
      }))
    : undefined
  const passwordHistory = Array.isArray(body.passwordHistory)
    ? (body.passwordHistory as Record<string, unknown>[]).map((entry) => ({
        Password: entry.password,
        LastUsedDate: entry.lastUsedDate,
      }))
    : (existing?.PasswordHistory ?? null)

  return {
    ...(existing ?? {}),
    Id: id,
    Type: body.type ?? existing?.Type ?? 1,
    ...(body.card ? { Card: body.card } : {}),
    ...(body.identity ? { Identity: body.identity } : {}),
    ...(body.sshKey ? { SshKey: body.sshKey } : {}),
    Edit: true,
    Favorite: body.favorite ?? existing?.Favorite ?? false,
    Reprompt: body.reprompt ?? existing?.Reprompt ?? 0,
    FolderId:
      body.folderId !== undefined
        ? body.folderId
        : (existing?.FolderId ?? null),
    OrganizationId:
      body.organizationId !== undefined
        ? body.organizationId
        : (existing?.OrganizationId ?? null),
    CollectionIds: body.collectionIds ?? existing?.CollectionIds ?? [],
    Name: body.name ?? existing?.Name ?? null,
    Notes: body.notes !== undefined ? body.notes : (existing?.Notes ?? null),
    Key: body.key !== undefined ? body.key : (existing?.Key ?? null),
    Fields: fields ?? existing?.Fields ?? [],
    PasswordHistory: passwordHistory,
    CreationDate: existing?.CreationDate ?? now,
    RevisionDate: now,
    ...(login
      ? {
          Login: {
            Username: login.username ?? null,
            Password: login.password ?? null,
            PasswordRevisionDate: login.passwordRevisionDate ?? null,
            Totp: login.totp ?? null,
            AutofillOnPageLoad: login.autofillOnPageLoad ?? null,
            Fido2Credentials: login.fido2Credentials ?? null,
            Uris: Array.isArray(login.uris)
              ? (login.uris as Record<string, unknown>[]).map((uri) => ({
                  Uri: uri.uri ?? null,
                  Match: uri.match ?? null,
                  UriChecksum: uri.uriChecksum ?? null,
                }))
              : [],
          },
        }
      : {}),
    ...(secureNote
      ? {
          SecureNote: {
            Type: secureNote.type ?? 0,
          },
        }
      : {}),
  }
}

/**
 * Starts a local stateful Bitwarden-compatible HTTP server for full-system E2E testing
 * (supports real PBKDF2 sign-in, unlock, sync, revision-date, cipher CRUD, trash, archive, and folders).
 */
export async function startMockBitwarden(options?: {
  email?: string
  masterPassword?: string
  userId?: string
}): Promise<MockBitwardenServer> {
  const email = options?.email ?? "e2e@keyward.test"
  const masterPassword = options?.masterPassword ?? "MasterPass!2026#E2E"
  const userId = options?.userId ?? "user-e2e-bitwarden"
  const kdf = { type: KdfType.Pbkdf2Sha256, iterations: 5000 }

  const userKey = sdk.make_user_key_aes256_cbc_hmac()
  const salt = masterKeySalt(email, null)
  const masterKey = vaultCrypto.deriveMasterKey(masterPassword, salt, kdf)
  const expectedHash = await masterPasswordHash(masterKey, masterPassword)
  const stretched = await stretchKey(masterKey)
  const wrappedUserKey = sdk.wrap_symmetric_key(userKey, stretched)
  const accessToken = makeJwt(userId, email)

  const encrypt = (text: string): string | null =>
    text ? sdk.symmetric_encrypt_string(text, userKey) : null
  const decrypt = (value: unknown): string =>
    typeof value === "string" && value
      ? sdk.symmetric_decrypt_string(value, userKey)
      : ""

  const encryptPasskey = (passkey: StoredPasskey): Record<string, unknown> => ({
    credentialId: encrypt(passkey.credentialId),
    keyType: encrypt(passkey.keyType),
    keyAlgorithm: encrypt(passkey.keyAlgorithm),
    keyCurve: encrypt(passkey.keyCurve),
    keyValue: encrypt(passkey.keyValue),
    rpId: encrypt(passkey.rpId),
    rpName: encrypt(passkey.rpName),
    userHandle: encrypt(passkey.userHandle),
    userName: encrypt(passkey.userName),
    userDisplayName: encrypt(passkey.userDisplayName),
    counter: encrypt(passkey.counter),
    discoverable: encrypt(passkey.discoverable),
    creationDate: passkey.creationDate,
  })

  const state: MockBitwardenState = {
    ciphers: [],
    folders: [],
    collections: [],
    organizations: [],
    equivalentDomains: [],
    revisionDate: Date.now(),
    syncCount: 0,
    revisionDateChecks: 0,
    passkeyOrigins: [],
  }
  let signInPasskey: {
    credentialId: string
    prfOption: Record<string, unknown>
  } | null = null
  const passkeyChallenges = new Set<string>()
  /** The second-step security key; like the real servers, only the newest challenge counts. */
  const securityKey = { required: false, challenge: "" }
  let vaultPageHeld = Promise.resolve()
  const holdVaultPage = () => {
    let release = () => {}
    vaultPageHeld = new Promise<void>((resolve) => {
      release = resolve
    })
    return release
  }

  const registerSignInPasskey = async (passkey: MockSignInPasskey) => {
    const privateKey = sdk.rsa_generate_keypair()
    signInPasskey = {
      credentialId: passkey.credentialId,
      prfOption: {
        EncryptedPrivateKey: sdk.wrap_decapsulation_key(
          privateKey,
          await stretchKey(passkey.prfOutput),
        ),
        EncryptedUserKey: sdk.encapsulate_key_unsigned(
          userKey,
          sdk.rsa_extract_public_key(privateKey),
        ),
        CredentialId: passkey.credentialId,
        Transports: [],
      },
    }
  }
  let nextCipherSeq = 1
  let nextFolderSeq = 1
  const failures: MockFailure[] = []
  const hangingResponses = new Set<http.ServerResponse>()

  const touchRevision = () => {
    state.revisionDate = Date.now() + 1000
  }

  const sendJson = (
    response: http.ServerResponse,
    status: number,
    payload: unknown,
  ) => {
    response.writeHead(status, { "Content-Type": "application/json" })
    response.end(JSON.stringify(payload))
  }

  /** Takes the first armed failure for the request off the list. */
  const takeFailure = (method: string, pathname: string) => {
    const index = failures.findIndex(
      (failure) => failure.method === method && failure.path === pathname,
    )
    return index < 0 ? null : (failures.splice(index, 1)[0] ?? null)
  }

  /**
   * The browser sends a request again, unseen, when a connection it reused drops without an
   * answer. Arming a reset therefore closes the idle connections, and while it is armed every
   * answer closes its connection, so the request the reset drops is the first on its connection
   * and its failure reaches the page.
   */
  const isResetArmed = () =>
    failures.some((failure) => failure.kind === "reset")

  const fail = (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    kind: MockFailureKind,
  ) => {
    switch (kind) {
      case "500":
        sendJson(response, 500, {
          message: "An error has occurred.",
          object: "error",
        })
        return
      case "reset":
        request.socket.resetAndDestroy()
        return
      case "hang":
        hangingResponses.add(response)
        response.on("close", () => hangingResponses.delete(response))
        return
    }
  }

  const endHangingRequests = () => {
    for (const response of hangingResponses) response.destroy()
    hangingResponses.clear()
  }

  /** Checks a passkey sign-in the way the real server does, short of the signature. */
  const acceptPasskeySignIn = (form: URLSearchParams) => {
    const challenge = form.get("token") ?? ""
    if (!passkeyChallenges.delete(challenge) || !signInPasskey) return null
    const deviceResponse = JSON.parse(form.get("deviceResponse") ?? "null")
    const clientData = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.fromBase64(deviceResponse?.response?.clientDataJSON ?? "", {
          alphabet: "base64url",
        }),
      ),
    )
    state.passkeyOrigins.push(String(clientData.origin))
    const isAssertion =
      deviceResponse.type === "public-key" &&
      deviceResponse.id === signInPasskey.credentialId &&
      typeof deviceResponse.response.authenticatorData === "string" &&
      typeof deviceResponse.response.signature === "string" &&
      Object.keys(deviceResponse.extensions ?? {}).length === 0 &&
      clientData.type === "webauthn.get" &&
      clientData.challenge === challenge
    return isAssertion ? signInPasskey : null
  }

  /** Checks a security key's second-step token the way the real servers do, short of the signature. */
  const acceptSecurityKey = (form: URLSearchParams): boolean => {
    const issued = securityKey.challenge
    securityKey.challenge = ""
    let token: Record<string, unknown>
    try {
      token = JSON.parse(form.get("twoFactorToken") ?? "")
    } catch {
      return false
    }
    const keyResponse = (token.response ?? {}) as Record<string, unknown>
    const clientData = clientDataOf(keyResponse.clientDataJson)
    state.passkeyOrigins.push(String(clientData.origin))
    return (
      form.get("twoFactorProvider") === "7" &&
      token.type === "public-key" &&
      typeof token.id === "string" &&
      token.rawId === token.id &&
      typeof token.extensions === "object" &&
      token.extensions !== null &&
      typeof keyResponse.authenticatorData === "string" &&
      typeof keyResponse.signature === "string" &&
      clientData.type === "webauthn.get" &&
      issued !== "" &&
      clientData.challenge === issued
    )
  }

  const server = http.createServer(async (request, response) => {
    const method = request.method ?? "GET"
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname

    if (isResetArmed()) response.setHeader("Connection", "close")
    const failure = takeFailure(method, pathname)
    if (failure?.kind === "delay")
      await new Promise((resolve) => setTimeout(resolve, failure.delayMs ?? 0))
    else if (failure && failure.kind !== "hangAfterCreate")
      return fail(request, response, failure.kind)

    if (pathname === "/" && method === "GET") {
      response.writeHead(200, { "Content-Type": "text/html" })
      response.end(
        '<!doctype html><title>Mock web vault</title><img src="/vault-page-hold" alt="">',
      )
      return
    }

    if (pathname === "/vault-page-hold" && method === "GET") {
      await vaultPageHeld
      response.writeHead(204)
      response.end()
      return
    }

    if (pathname === "/identity/accounts/prelogin" && method === "POST") {
      return sendJson(response, 200, {
        kdf: kdf.type,
        kdfIterations: kdf.iterations,
      })
    }

    if (
      pathname === "/identity/accounts/webauthn/assertion-options" &&
      method === "GET"
    ) {
      const challenge = newChallenge()
      passkeyChallenges.add(challenge)
      return sendJson(response, 200, {
        options: {
          challenge,
          rpId: "localhost",
          timeout: 60000,
          allowCredentials: [],
          userVerification: "required",
          hints: [],
        },
        token: challenge,
        object: "webAuthnLoginAssertionOptions",
      })
    }

    if (pathname === "/identity/connect/token" && method === "POST") {
      const form = new URLSearchParams(await readBody(request))
      const grantType = form.get("grant_type")
      if (grantType === "webauthn") {
        const passkeyLogin = acceptPasskeySignIn(form)
        if (!passkeyLogin) {
          return sendJson(response, 400, {
            error: "invalid_grant",
            ErrorModel: { Message: "Invalid credential." },
          })
        }
        return sendJson(response, 200, {
          access_token: accessToken,
          expires_in: 3600,
          token_type: "Bearer",
          refresh_token: "mock-refresh-token",
          Key: wrappedUserKey,
          UserDecryptionOptions: {
            HasMasterPassword: true,
            MasterPasswordUnlock: {
              Kdf: { KdfType: kdf.type, Iterations: kdf.iterations },
              MasterKeyEncryptedUserKey: wrappedUserKey,
              Salt: salt,
            },
            WebAuthnPrfOption: passkeyLogin.prfOption,
          },
        })
      }
      if (grantType === "password") {
        const sentEmail = (form.get("username") ?? "").trim().toLowerCase()
        const sentHash = form.get("password") ?? ""
        if (sentEmail !== email.toLowerCase() || sentHash !== expectedHash) {
          return sendJson(response, 400, {
            error: "invalid_grant",
            error_description: "invalid_username_or_password",
          })
        }
        if (securityKey.required && !form.has("twoFactorToken")) {
          securityKey.challenge = newChallenge()
          return sendJson(response, 400, {
            error: "invalid_grant",
            error_description: "Two factor required.",
            TwoFactorProviders2: {
              "0": null,
              "7": {
                challenge: securityKey.challenge,
                timeout: 60000,
                rpId: "localhost",
                // Empty, so the browser finds the key the test makes after this challenge; the
                // real servers list the account's keys.
                allowCredentials: [],
                userVerification: "discouraged",
                extensions: {
                  appid: `http://${request.headers.host}/app-id.json`,
                },
              },
            },
          })
        }
        if (securityKey.required && !acceptSecurityKey(form)) {
          return sendJson(response, 400, {
            error: "invalid_grant",
            ErrorModel: { Message: "Two-step token is invalid. Try again." },
          })
        }
      }
      return sendJson(response, 200, {
        access_token: accessToken,
        expires_in: 3600,
        token_type: "Bearer",
        refresh_token: "mock-refresh-token",
        Key: wrappedUserKey,
      })
    }

    if (pathname === "/api/accounts/revision-date" && method === "GET") {
      state.revisionDateChecks++
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(String(state.revisionDate))
      return
    }

    if (pathname === "/api/sync" && method === "GET") {
      state.syncCount++
      return sendJson(response, 200, {
        Profile: {
          Id: userId,
          Email: email,
          PrivateKey: state.privateKey,
          Organizations: state.organizations,
        },
        Folders: state.folders,
        Collections: state.collections,
        Ciphers: state.ciphers,
        Domains: {
          EquivalentDomains: state.equivalentDomains,
          GlobalEquivalentDomains: [],
        },
        UserDecryption: {
          WebAuthnPrfOptions: signInPasskey ? [signInPasskey.prfOption] : [],
        },
      })
    }

    if (
      (pathname === "/api/ciphers" || pathname === "/api/ciphers/create") &&
      method === "POST"
    ) {
      const raw = JSON.parse(await readBody(request)) as Record<string, unknown>
      const cipherBody =
        pathname === "/api/ciphers/create"
          ? {
              ...(raw.cipher as Record<string, unknown>),
              collectionIds: raw.collectionIds,
            }
          : raw
      const id = `cipher-created-${nextCipherSeq++}`
      const created = toPascalCipher(id, cipherBody)
      state.ciphers.push(created)
      touchRevision()
      if (failure?.kind === "hangAfterCreate")
        return fail(request, response, "hang")
      return sendJson(response, 200, created)
    }

    const cipherMatch = pathname.match(/^\/api\/ciphers\/([^/]+)(\/(.+))?$/)
    if (cipherMatch) {
      const id = decodeURIComponent(cipherMatch[1] ?? "")
      const action = cipherMatch[3] ?? ""
      const index = state.ciphers.findIndex((cipher) => cipher.Id === id)
      if (index < 0) return sendJson(response, 404, { message: "Not found" })
      const current = state.ciphers[index]
      if (!current) return sendJson(response, 404, { message: "Not found" })

      if (!action && method === "PUT") {
        const body = JSON.parse(await readBody(request)) as Record<
          string,
          unknown
        >
        const updated = toPascalCipher(id, body, current)
        state.ciphers[index] = updated
        touchRevision()
        return sendJson(response, 200, updated)
      }
      if (action === "details" && method === "GET")
        return sendJson(response, 200, current)
      if (action === "collections" && method === "PUT") {
        const body = JSON.parse(await readBody(request)) as {
          collectionIds: string[]
        }
        state.ciphers[index] = { ...current, CollectionIds: body.collectionIds }
        touchRevision()
        return sendJson(response, 200, state.ciphers[index])
      }
      if (action === "partial" && method === "PUT") {
        const body = JSON.parse(await readBody(request)) as {
          folderId?: string | null
          favorite?: boolean
        }
        state.ciphers[index] = {
          ...current,
          FolderId: body.folderId ?? null,
          Favorite: Boolean(body.favorite),
        }
        touchRevision()
        return sendJson(response, 200, state.ciphers[index])
      }
      if (action === "delete" && method === "PUT") {
        state.ciphers[index] = {
          ...current,
          DeletedDate: new Date().toISOString(),
        }
        touchRevision()
        response.writeHead(200)
        response.end()
        return
      }
      if (action === "restore" && method === "PUT") {
        const { DeletedDate: _removed, ...rest } = current
        state.ciphers[index] = rest
        touchRevision()
        return sendJson(response, 200, rest)
      }
      if (action === "archive" && method === "PUT") {
        state.ciphers[index] = {
          ...current,
          ArchivedDate: new Date().toISOString(),
        }
        touchRevision()
        return sendJson(response, 200, state.ciphers[index])
      }
      if (action === "unarchive" && method === "PUT") {
        const { ArchivedDate: _removed, ...rest } = current
        state.ciphers[index] = rest
        touchRevision()
        return sendJson(response, 200, rest)
      }
      if (!action && method === "DELETE") {
        state.ciphers.splice(index, 1)
        touchRevision()
        response.writeHead(200)
        response.end()
        return
      }
    }

    if (pathname === "/api/folders" && method === "POST") {
      const body = JSON.parse(await readBody(request)) as { name: string }
      const folder = {
        Id: `folder-created-${nextFolderSeq++}`,
        Name: body.name,
      }
      state.folders.push(folder)
      touchRevision()
      return sendJson(response, 200, folder)
    }

    const folderMatch = pathname.match(/^\/api\/folders\/([^/]+)$/)
    if (folderMatch) {
      const id = decodeURIComponent(folderMatch[1] ?? "")
      const index = state.folders.findIndex((folder) => folder.Id === id)
      if (index < 0) return sendJson(response, 404, { message: "Not found" })
      if (method === "PUT") {
        const body = JSON.parse(await readBody(request)) as { name: string }
        state.folders[index] = { Id: id, Name: body.name }
        touchRevision()
        return sendJson(response, 200, state.folders[index])
      }
      if (method === "DELETE") {
        state.folders.splice(index, 1)
        for (const cipher of state.ciphers) {
          if (cipher.FolderId === id) cipher.FolderId = null
        }
        touchRevision()
        response.writeHead(200)
        response.end()
        return
      }
    }

    response.writeHead(404)
    response.end("Not Found")
  })

  const port = await listenOnLoopback(server)
  return {
    url: `http://127.0.0.1:${port}`,
    email,
    masterPassword,
    userId,
    userKey,
    wrappedUserKey,
    encrypt,
    decrypt,
    encryptPasskey,
    registerSignInPasskey,
    holdVaultPage,
    requireSecurityKey() {
      securityKey.required = true
    },
    failNext(failure) {
      failures.push(failure)
      if (failure.kind === "reset") server.closeIdleConnections()
    },
    addLogin({ username: loginName, password, uri }) {
      state.ciphers.push(
        loginCipher(
          { encrypt },
          {
            id: `cipher-created-${nextCipherSeq++}`,
            username: loginName,
            password,
            uri,
          },
        ),
      )
      touchRevision()
    },
    state,
    reset(seed) {
      state.privateKey = seed?.privateKey
      state.organizations = [...(seed?.organizations ?? [])]
      state.collections = [...(seed?.collections ?? [])]
      state.ciphers = seed?.ciphers ? [...seed.ciphers] : []
      state.folders = seed?.folders ? [...seed.folders] : []
      state.equivalentDomains = seed?.equivalentDomains
        ? [...seed.equivalentDomains]
        : []
      state.syncCount = 0
      state.revisionDateChecks = 0
      state.revisionDate = Date.now()
      state.passkeyOrigins = []
      securityKey.required = false
      securityKey.challenge = ""
      failures.length = 0
      endHangingRequests()
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        // A hanging request would keep the server from closing.
        server.closeAllConnections()
      }),
  }
}
