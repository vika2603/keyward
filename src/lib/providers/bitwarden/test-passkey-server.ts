import { vi } from "vitest"
import { isRecord } from "@/lib/guards"

type Cipher = Record<string, unknown>

export function makeSync(ciphers: Cipher[]) {
  return {
    Profile: { Organizations: [] },
    Folders: [],
    Collections: [],
    Ciphers: ciphers,
  }
}

/** The subset of the Bitwarden API used to add or remove passkeys on test logins. */
export function stubPasskeyServer(ciphers: Cipher[]) {
  function updatePasskeys(
    id: string | undefined,
    name: unknown,
    credentials: unknown,
  ) {
    const index = ciphers.findIndex((cipher) => cipher.Id === id)
    const previous = ciphers[index]
    if (!previous || !isRecord(previous.Login)) return Response.json({})
    const updated = {
      ...previous,
      Name: name ?? previous.Name,
      Login: { ...previous.Login, Fido2Credentials: credentials },
    }
    ciphers[index] = updated
    return Response.json(updated)
  }

  async function respond(url: string | URL, init: RequestInit = {}) {
    const target = String(url)
    if (target.includes("/sync")) return Response.json(makeSync(ciphers))
    if (typeof init.body !== "string") return Response.json({})
    const body: unknown = JSON.parse(init.body)
    if (!isRecord(body) || !isRecord(body.login)) return Response.json({})
    const login = body.login
    if (init.method === "POST" && target.endsWith("/ciphers")) {
      const created = {
        Id: `cipher-${ciphers.length + 1}`,
        Type: body.type,
        Edit: true,
        Reprompt: 0,
        Name: body.name,
        Login: {
          Username: login.username,
          Password: login.password,
          Uris: login.uris,
          Fido2Credentials: login.fido2Credentials,
        },
      }
      ciphers.push(created)
      return Response.json(created)
    }
    if (init.method !== "PUT" || !target.includes("/ciphers/"))
      return Response.json({})
    return updatePasskeys(
      target.split("/").pop(),
      body.name,
      login.fido2Credentials,
    )
  }
  vi.stubGlobal("fetch", vi.fn(respond))
}
