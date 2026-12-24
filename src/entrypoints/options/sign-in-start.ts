import { callBackground } from "@/background/api"
import type { PendingSignInView } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  isCloudServer,
  tryNormalizeServerAddress,
} from "@/lib/providers/bitwarden/server"
import type { PasswordsAccount } from "./passwords-sign-in"
import {
  lastServerItem,
  selfHostedEndpointsItem,
  selfHostedServerItem,
} from "./remembered-server"
import {
  type SelfHostedServer,
  type ServerChoice,
  serverChoiceOf,
  signInTarget,
} from "./server-picker"

/** How long the form waits for Passwords, whose helper can be slow, before it opens without it. */
const PASSWORDS_WAIT_MS = 300

/** What the sign-in form opens with, so that it shows complete rather than changing as it loads. */
export interface SignInStart {
  /** A sign-in that still waits for its second step, as from before a reload of the page. */
  pending: PendingSignInView | null
  serverChoice: ServerChoice
  selfHosted: SelfHostedServer
  /** The self-hosted servers of the signed-in accounts, offered as choices. */
  knownServers: SelfHostedServer[]
  /** The accounts Passwords keeps for the server; null while it has not answered. */
  passwordsAccounts: PasswordsAccount[] | null
}

/** The start of a form that could not load what was remembered: bitwarden.com, and nothing else. */
export const EMPTY_START: SignInStart = {
  pending: null,
  serverChoice: "us",
  selfHosted: { address: "", endpoints: {} },
  knownServers: [],
  passwordsAccounts: null,
}

/** An address as saved by an earlier version, normalized; empty when it is not an address. */
function savedAddress(address: string): string {
  return tryNormalizeServerAddress(address) ?? ""
}

/** The servers of the signed-in accounts; without the accounts, only the last one set up is offered. */
async function knownSelfHostedServers(): Promise<SelfHostedServer[]> {
  const accounts = await callBackground("bitwarden.accounts", null).catch(
    () => [],
  )
  const servers = new Map<string, SelfHostedServer>()
  for (const { server, endpoints } of accounts) {
    if (isCloudServer(server) || servers.has(server)) continue
    servers.set(server, { address: server, endpoints: endpoints ?? {} })
  }
  return [...servers.values()]
}

async function passwordsAccountsFor(
  target: ReturnType<typeof signInTarget>,
): Promise<PasswordsAccount[] | null> {
  if (!target) return null
  const { promise: waitedLongEnough, resolve } = Promise.withResolvers<null>()
  const timer = setTimeout(resolve, PASSWORDS_WAIT_MS, null)
  const accounts = callBackground("bitwarden.passwordsLogins", target)
  try {
    return await Promise.race([accounts, waitedLongEnough])
  } catch {
    // The form asks again itself.
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function loadSignInStart(): Promise<SignInStart> {
  const [knownServers, pending, lastServer, savedServer, savedEndpoints] =
    await Promise.all([
      knownSelfHostedServers(),
      callBackground("bitwarden.pendingSignIn", null),
      lastServerItem.getValue(),
      selfHostedServerItem.getValue(),
      selfHostedEndpointsItem.getValue(),
    ])
  const server = pending ? pending.server : savedAddress(lastServer)
  const serverChoice = serverChoiceOf(server)
  const selfHosted: SelfHostedServer =
    serverChoice === "selfHosted"
      ? {
          address: server,
          endpoints: pending ? (pending.endpoints ?? {}) : savedEndpoints,
        }
      : { address: savedAddress(savedServer), endpoints: savedEndpoints }
  const passwordsAccounts = pending
    ? null
    : await passwordsAccountsFor(signInTarget(serverChoice, selfHosted))
  return { pending, serverChoice, selfHosted, knownServers, passwordsAccounts }
}
