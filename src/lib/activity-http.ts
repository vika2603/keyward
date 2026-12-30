/** Diagnostics list fixed route templates. A runtime path never becomes a label. */
const endpoints = [
  ["POST", "identity/accounts/prelogin/password", "identity.prelogin"],
  ["POST", "identity/accounts/prelogin", "identity.legacyPrelogin"],
  [
    "GET",
    "identity/accounts/webauthn/assertion-options",
    "identity.passkeyOptions",
  ],
  ["POST", "identity/connect/token", "identity.token"],
  ["POST", "api/two-factor/send-email-login", "identity.sendEmailCode"],
  ["GET", "api/sync", "vault.sync"],
  ["GET", "api/accounts/revision-date", "vault.revisionDate"],
  ["POST", "api/ciphers", "cipher.create"],
  ["POST", "api/ciphers/create", "cipher.createOrganization"],
  ["PUT", "api/ciphers/:id", "cipher.update"],
  ["DELETE", "api/ciphers/:id", "cipher.delete"],
  ["GET", "api/ciphers/:id/details", "cipher.details"],
  ["PUT", "api/ciphers/:id/collections", "cipher.collections"],
  ["PUT", "api/ciphers/:id/partial", "cipher.partial"],
  ["PUT", "api/ciphers/:id/restore", "cipher.restore"],
  ["PUT", "api/ciphers/:id/delete", "cipher.trash"],
  ["PUT", "api/ciphers/:id/archive", "cipher.archive"],
  ["PUT", "api/ciphers/:id/unarchive", "cipher.unarchive"],
  ["POST", "api/folders", "folder.create"],
  ["PUT", "api/folders/:id", "folder.update"],
  ["DELETE", "api/folders/:id", "folder.delete"],
] as const

export const BITWARDEN_ROUTES = /* @__PURE__ */ endpoints.map(
  ([, route]) => route,
)

export function bitwardenHttpActivity(
  service: "api" | "identity",
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  hasBody: boolean,
  timeoutMs: number,
) {
  const pathname = path.split(/[?#]/, 1)[0] ?? ""
  // POST /ciphers/create names an operation. PUT /ciphers/create addresses an item.
  const template =
    method === "POST"
      ? pathname
      : pathname.replace(/^\/(ciphers|folders)\/[^/]+(?=\/|$)/, "/$1/:id")
  const match = endpoints.find(
    ([verb, route]) => verb === method && route === service + template,
  )
  return {
    operation: match?.[2] ?? "bitwarden.request",
    method,
    params: {
      ...(match && { route: match[1] }),
      hasQuery: path[pathname.length] === "?",
      hasBody,
      timeoutMs,
    },
  } as const
}
