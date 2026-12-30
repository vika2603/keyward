import { localActivity } from "@/lib/activity-details"
import type { ActivityStats, LogEntry } from "@/lib/diagnostics"
import { isRecord } from "@/lib/guards"
import { HelperCapabilities } from "./helper-capabilities"
import type { HelperMessage } from "./helper-port"
import { passwordHost, TOTP_SOURCE } from "./listing"
import { Cmd } from "./protocol"
import { entrySlots, isLoginEntry, isNeverSavedEntry } from "./protocol-replies"

/** Never copy native payloads. Even listing replies can contain passwords and codes. */
export function plainReplyStats(
  reply: HelperMessage,
): ActivityStats | undefined {
  if (reply.cmd === Cmd.SiteStatus)
    return { keepsLogins: reply.payload === "RememberLoginAndPassword" }
  if (reply.cmd === Cmd.Hello) {
    const { canFillCodes, canSaveWithoutUsername } = new HelperCapabilities(
      reply.capabilities,
    )
    return { canFillCodes, canSaveWithoutUsername }
  }
  return undefined
}

export type QuerySummary = Pick<LogEntry, "result" | "matchedLogins">

/** Project successful replies by command. Only an active site lookup opts in to local labels. */
export function querySummary(
  cmd: number,
  decoded: Record<string, unknown>,
  trace: boolean,
  labelHost?: string,
): QuerySummary {
  if (
    cmd !== Cmd.GetLoginNamesForUrl &&
    (!trace ||
      (cmd !== Cmd.GetPasswordForLoginName &&
        cmd !== Cmd.GetOneTimeCodes &&
        cmd !== Cmd.DidFillOneTimeCode))
  )
    return {}
  const slots = entrySlots(decoded)
  const entries = slots.filter(isRecord)
  const result: ActivityStats = { entries: entries.length }
  if (!trace) return { result }
  result.listed = slots.length
  result.invalidEntries = slots.length - entries.length
  if (cmd === Cmd.GetLoginNamesForUrl) {
    const logins = entries.filter(isLoginEntry)
    result.logins = logins.length
    result.emptyUsernames = logins.filter((entry) => entry.USR === "").length
    result.neverSavedEntries = entries.filter(isNeverSavedEntry).length
    result.invalidEntries =
      slots.length - logins.length - result.neverSavedEntries
    if (labelHost)
      return {
        result,
        matchedLogins: logins.slice(0, 25).map((entry) => ({
          username: (entry.USR as string).slice(0, 256),
          host: localActivity.host(
            Array.isArray(entry.sites) && entry.sites.length
              ? passwordHost(entry.sites[0])
              : labelHost,
          ),
        })),
      }
  } else if (cmd === Cmd.GetPasswordForLoginName) {
    result.passwordEntries = entries.filter(
      ({ PWD }) => typeof PWD === "string" && !!PWD,
    ).length
  } else {
    result.authenticatorEntries = entries.filter(
      (entry) => entry.source === TOTP_SOURCE,
    ).length
    if (cmd === Cmd.DidFillOneTimeCode)
      result.codeEntries = entries.filter(
        ({ code }) => typeof code === "number" || typeof code === "string",
      ).length
  }
  return { result }
}
