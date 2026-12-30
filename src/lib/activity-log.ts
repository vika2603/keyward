import type { Activity, ActivityStats, LogEntry } from "./diagnostics"

export const LOG_LEVELS = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR"] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

// Decision events may include these counters, flags and protocol enums only.
// Both collection and sharing project the event's own subset.
type EventField =
  | "phase"
  | "problem"
  | "hasError"
  | "mode"
  | "kind"
  | "configured"
  | "excluded"
  | "ready"
  | "locked"
  | "matches"
  | "vaults"
  | "timeoutMs"
  | "isTopFrame"
  | "autoSubmit"
  | "fieldCount"
  | "hasUsername"
  | "newPassword"
  | "items"
  | "frames"
  | "matchRule"
  | "checks"
  | "cmd"
  | "tagged"
  | "replyMatch"
  | "pendingRequests"
  | "hosts"
  | "skippedHosts"
  | "siteFiltered"
  | "duplicates"
  | "withoutCodes"
  | "withCodes"
  | "passkeys"
  | "hasPreferredLogin"
  | "https"
  | "codeLookupFailed"
  | "restart"
  | "candidates"
  | "failed"

function group(
  location: string | undefined,
  channel: Activity["channel"] = "worker",
  source = "background",
) {
  return <const Fields extends EventField[]>(
    level: LogLevel,
    en: string,
    zh: string,
    ...fields: Fields
  ) => ({
    channel,
    source,
    level,
    en,
    zh,
    fields,
    location,
  })
}

const toolbar = group(
  __KEYWARD_DEBUG__ ? "background/toolbar.ts · watchToolbar" : undefined,
  "worker",
  "toolbar",
)
const sync = group(
  __KEYWARD_DEBUG__
    ? "lib/providers/bitwarden/vault-cache.ts · VaultCache"
    : undefined,
  "worker",
  "bitwarden",
)
const frame = group(
  __KEYWARD_DEBUG__ ? "background/autofill.ts · frameAllowed" : undefined,
  "page",
)
const config = group(
  __KEYWARD_DEBUG__ ? "background/autofill.ts · contentConfig" : undefined,
  "page",
)
const menu = group(
  __KEYWARD_DEBUG__ ? "background/menu-state.ts · menuState" : undefined,
  "match",
)
const shortcut = group(
  __KEYWARD_DEBUG__ ? "background/fill-shortcut.ts · fillFirst" : undefined,
  "page",
)
const fill = group(
  __KEYWARD_DEBUG__ ? "background/autofill.ts · fillLogin" : undefined,
  "page",
)
const field = group(
  __KEYWARD_DEBUG__ ? "background/autofill.ts · fillOneField" : undefined,
  "page",
)
const gate = group(
  __KEYWARD_DEBUG__
    ? "background/submission-gate.ts · SubmissionGate"
    : undefined,
)
const submitted = group(
  __KEYWARD_DEBUG__ ? "background/save-prompt.ts · onSubmitted" : undefined,
)
const decision = group(
  __KEYWARD_DEBUG__
    ? "background/save-decision.ts · evaluateReadySubmission"
    : undefined,
)
const prompt = group(
  __KEYWARD_DEBUG__ ? "background/save-prompt.ts · showPrompt" : undefined,
)
const write = group(
  __KEYWARD_DEBUG__ ? "background/save-prompt.ts · confirmPrompt" : undefined,
)
const unlock = group(
  __KEYWARD_DEBUG__
    ? "background/locked-save.ts · unlockAndSavePrompt"
    : undefined,
)

const cache = group(
  __KEYWARD_DEBUG__
    ? "lib/providers/bitwarden/vault-cache.ts · matchingLogins"
    : undefined,
  "match",
  "bitwarden",
)

const pairing = group(
  __KEYWARD_DEBUG__ ? "background/handlers/menu.ts · menu.connect" : undefined,
)
const nativePort = group(
  __KEYWARD_DEBUG__
    ? "lib/providers/apple/helper-port.ts · HelperPort"
    : undefined,
  "apple",
)
const listing = group(
  __KEYWARD_DEBUG__
    ? "lib/providers/apple/helper-listings.ts · HelperListings.list"
    : undefined,
  "match",
  "apple",
)
const appleMatch = group(
  __KEYWARD_DEBUG__
    ? "lib/providers/apple/apple-provider.ts · listForPage"
    : undefined,
  "match",
  "apple",
)
const handshake = group(
  __KEYWARD_DEBUG__
    ? "lib/providers/apple/helper-session.ts · HelperSession"
    : undefined,
  "apple",
)
export const LOG_EVENTS = {
  "apple.send": nativePort(
    "TRACE",
    "Sending helper request",
    "向助手发送请求",
    "cmd",
    "tagged",
    "pendingRequests",
  ),
  "apple.reply": nativePort(
    "TRACE",
    "Matched helper reply to request",
    "助手回复已关联到请求",
    "cmd",
    "replyMatch",
    "pendingRequests",
  ),
  "apple.unmatched": nativePort(
    "TRACE",
    "Dropped reply without a waiting request",
    "没有对应的等待请求，已忽略回复",
    "cmd",
    "tagged",
    "pendingRequests",
  ),
  "apple.challenge": handshake(
    "TRACE",
    "Requesting a pairing code",
    "向助手请求配对码",
    "restart",
  ),
  "apple.verify": handshake("TRACE", "Verifying pairing", "正在验证配对"),
  "apple.list": listing(
    "TRACE",
    "Requested a new listing",
    "向助手发起列表查询",
    "kind",
  ),
  "apple.join": listing(
    "TRACE",
    "Joined a pending listing",
    "复用进行中的列表查询",
    "kind",
  ),
  "apple.cached": listing(
    "TRACE",
    "Reused a recent listing",
    "复用最近的列表结果",
    "kind",
  ),
  "apple.hosts": appleMatch(
    "TRACE",
    "Selected hosts for lookup",
    "已选择查询域名",
    "hosts",
    "skippedHosts",
  ),
  "apple.merge": appleMatch(
    "TRACE",
    "Filtered and merged logins",
    "已按站点筛选并合并登录项",
    "candidates",
    "siteFiltered",
    "duplicates",
    "matches",
  ),
  "apple.codes": group(
    __KEYWARD_DEBUG__
      ? "lib/providers/apple/apple-provider.ts · logins"
      : undefined,
    "match",
    "apple",
  )(
    "TRACE",
    "Checked code availability for logins",
    "已检查登录项的验证码可用性",
    "items",
    "withCodes",
    "codeLookupFailed",
  ),
  "apple.skipCodes": group(
    __KEYWARD_DEBUG__
      ? "lib/providers/apple/apple-provider.ts · logins"
      : undefined,
    "match",
    "apple",
  )(
    "TRACE",
    "Skipped code listing for this request",
    "本次请求跳过验证码查询",
    "withoutCodes",
  ),
  "pairing.panel": pairing(
    "INFO",
    "Opened pairing in the current side panel",
    "在当前侧边栏中配对",
  ),
  "pairing.popup": pairing(
    "INFO",
    "No side panel accepted pairing, requested the popup",
    "当前窗口没有侧边栏接收配对，转至弹窗",
  ),
  "match.cache": cache(
    "TRACE",
    "Checking cached logins",
    "从内存缓存检查登录项",
    "candidates",
  ),
  "match.snapshot": cache(
    "TRACE",
    "Checking addresses from the local snapshot",
    "从本地快照检查登录地址",
    "candidates",
  ),
  "match.rule": group(
    __KEYWARD_DEBUG__
      ? "lib/providers/bitwarden/bitwarden-provider.ts · logins"
      : undefined,
    "match",
    "bitwarden",
  )(
    "TRACE",
    "Checked saved addresses by rule",
    "按规则检查已保存的地址",
    "matchRule",
    "checks",
    "matches",
  ),
  "toolbar.reuse": toolbar(
    "TRACE",
    "Reused matches for the active tab",
    "复用当前标签页的匹配结果",
  ),
  "toolbar.superseded": toolbar(
    "TRACE",
    "A newer tab refresh replaced this lookup",
    "标签页再次刷新，忽略上一次查询结果",
  ),
  "apple.phase": group(
    __KEYWARD_DEBUG__
      ? "background/index.ts · apple.helper.onChange"
      : undefined,
    "apple",
    "helper",
  )(
    "INFO",
    "Apple Passwords session changed",
    "Apple 密码会话状态变化",
    "phase",
    "problem",
    "hasError",
  ),
  "vault.locked": group(
    __KEYWARD_DEBUG__ ? "background/index.ts · bitwarden.onChange" : undefined,
    "worker",
    "bitwarden",
  )("INFO", "Vault locked", "密码库已锁定"),
  "sync.joined": sync(
    "DEBUG",
    "Joined a sync already in progress",
    "复用正在进行的同步",
  ),
  "sync.retry": sync(
    "INFO",
    "Items changed during download, retrying sync",
    "下载时条目发生变化，重新同步",
  ),
  "sync.unchanged": sync(
    "DEBUG",
    "Server revision is unchanged, skipped download",
    "服务器版本未变，跳过下载",
  ),
  "sync.fallback": sync(
    "WARN",
    "Revision check unavailable, requesting full sync",
    "无法检查服务器版本，改为完整同步",
  ),
  "sync.failed": sync(
    "ERROR",
    "Background refresh failed, kept the local copy",
    "后台刷新失败，保留本地副本",
  ),
  "worker.restart": group(
    __KEYWARD_DEBUG__ ? "lib/diagnostics.ts · restore" : undefined,
  )("INFO", "Background worker restarted", "扩展后台已重启"),
  "frame.siteDisabled": frame(
    "INFO",
    "Filling disabled by the frame’s site rule",
    "当前框架的站点规则已关闭填充",
  ),
  "frame.paused": frame(
    "INFO",
    "Filling paused for this site",
    "本站已暂停填充",
  ),
  "frame.topDisabled": frame(
    "INFO",
    "Filling disabled by the top page’s site rule",
    "顶层页面的站点规则已关闭填充",
  ),
  "frame.crossSite": frame(
    "INFO",
    "Site rule blocks cross-site frame filling",
    "站点规则禁止跨站框架填充",
  ),
  "frame.topMissing": frame(
    "WARN",
    "Top page unavailable, cross-site filling disabled",
    "无法读取顶层页面，且未启用跨站填充",
  ),
  "frame.unavailable": group(
    __KEYWARD_DEBUG__ ? "background/autofill.ts · allowedPage" : undefined,
    "page",
  )("WARN", "Frame has no accessible web page", "无法获取框架的网页地址"),
  "frame.noVault": config(
    "INFO",
    "No eligible vault for this frame",
    "当前框架没有可用的密码库",
    "configured",
    "excluded",
  ),
  "frame.menuOff": config(
    "INFO",
    "Site rule disables the field menu",
    "站点规则关闭了输入框菜单",
  ),
  "menu.localOnly": menu(
    "DEBUG",
    "Generating a suggestion locally, skipped vault lookup",
    "本地生成注册建议，本次未查库",
  ),
  "menu.otherOrigin": menu(
    "INFO",
    "Hid logins in a cross-origin registration frame",
    "跨源注册框架不展示登录项",
  ),
  "shortcut.noTab": shortcut(
    "WARN",
    "No active tab for the fill shortcut",
    "快捷填充未找到活动标签页",
  ),
  "shortcut.noField": shortcut(
    "INFO",
    "No frame reported a login field",
    "没有框架返回可填充的登录字段",
    "frames",
    "failed",
  ),
  "shortcut.target": shortcut(
    "DEBUG",
    "Selected a frame for shortcut filling",
    "已选定快捷填充的目标框架",
    "frames",
    "isTopFrame",
  ),
  "shortcut.noDocument": shortcut(
    "WARN",
    "Selected document is no longer available",
    "选中的目标文档已不可用",
  ),
  "shortcut.noLogin": shortcut(
    "INFO",
    "No login available for the selected field",
    "目标字段没有可填充的登录项",
  ),
  "shortcut.cycle": shortcut(
    "INFO",
    "Cycling through matching logins, auto-submit disabled",
    "轮换匹配的登录项，停用自动提交",
    "matches",
  ),
  "menu.ready": menu(
    "TRACE",
    "Prepared menu choices",
    "已整理菜单候选项",
    "kind",
    "vaults",
    "matches",
    "passkeys",
    "hasPreferredLogin",
  ),
  "fill.target": group(
    __KEYWARD_DEBUG__ ? "background/autofill.ts · fillableDocument" : undefined,
    "page",
  )(
    "TRACE",
    "Verified target document and vault eligibility",
    "已核对目标文档和可用密码库",
    "isTopFrame",
    "https",
  ),
  "fill.vaultExcluded": group(
    __KEYWARD_DEBUG__ ? "background/autofill.ts · fillableDocument" : undefined,
    "page",
  )(
    "WARN",
    "Selected vault is no longer eligible for this page",
    "所选密码库已不适用于当前页面",
  ),
  "fill.usernameOnly": fill(
    "INFO",
    "Page reported no fillable password field, filling username only",
    "页面未报告可填充的密码框，仅填充用户名",
  ),
  "fill.usernameFirst": fill(
    "DEBUG",
    "Sending username before requesting the password",
    "先发送用户名，再向密码库请求密码",
  ),
  "fill.probeFailed": group(
    __KEYWARD_DEBUG__
      ? "background/autofill.ts · hasNoPasswordField"
      : undefined,
    "page",
  )(
    "WARN",
    "Password field probe failed, continuing with the normal fill",
    "密码框探测失败，继续常规填充",
  ),
  "fill.insecure": group(
    __KEYWARD_DEBUG__ ? "background/autofill.ts · checkTransport" : undefined,
    "page",
  )(
    "WARN",
    "Blocked an HTTPS login on an HTTP page",
    "已阻止在 HTTP 页面填充 HTTPS 登录项",
  ),
  "fill.changeActive": fill(
    "INFO",
    "Password change in progress, skipped auto-submit",
    "正在修改密码，跳过自动提交",
  ),
  "fill.deliver": fill(
    "TRACE",
    "Sending login to the checked document",
    "向已核验的文档发送登录项",
    "autoSubmit",
    "fieldCount",
  ),
  "fill.declined": group(
    __KEYWARD_DEBUG__ ? "background/autofill.ts · sendToChecked" : undefined,
    "page",
  )(
    "WARN",
    "Target document returned false for the fill",
    "目标文档返回填充未完成",
  ),
  "fill.navigated": group(
    __KEYWARD_DEBUG__ ? "background/autofill.ts · sendToChecked" : undefined,
    "page",
  )(
    "WARN",
    "Document changed before delivery completed",
    "填充消息送达前文档已切换",
  ),
  "fill.noTarget": field(
    "INFO",
    "No eligible field at the selected position",
    "所选位置没有可填充字段",
  ),
  "fill.noMatch": field(
    "WARN",
    "Selected login no longer matches the page",
    "选中的登录项已不匹配页面",
  ),
  "fill.empty": field(
    "INFO",
    "Selected login has no value for this field",
    "所选登录项的目标字段为空",
    "kind",
  ),
  "fill.paused": group(
    __KEYWARD_DEBUG__
      ? "background/autofill.ts · fillOneField / fillCode"
      : undefined,
    "page",
  )(
    "INFO",
    "Filling paused while waiting for the vault",
    "等待密码库期间已暂停填充",
  ),
  "submission.noPage": gate(
    "WARN",
    "Submission page unavailable, skipped evaluation",
    "无法获取提交页面，跳过保存判断",
  ),
  "submission.wait": gate(
    "TRACE",
    "Waiting for a relevant request or navigation",
    "等待相关请求或页面跳转",
    "timeoutMs",
  ),
  "submission.replaced": gate(
    "DEBUG",
    "A newer submission replaced this one",
    "已有新提交，忽略上一次提交",
  ),
  "submission.cancelled": gate(
    "INFO",
    "Cancelled pending submission",
    "已取消等待中的提交",
  ),
  "submission.http": gate(
    "WARN",
    "HTTP error on a related request, discarded submission",
    "相关请求返回 HTTP 错误，放弃本次提交",
  ),
  "submission.network": gate(
    "WARN",
    "Related request failed, discarded submission",
    "相关请求网络失败，放弃本次提交",
  ),
  "submission.hold": gate(
    "TRACE",
    "Page asks for a password again, waiting to recheck",
    "页面再次要求输入密码，等待复查",
    "timeoutMs",
  ),
  "submission.retry": gate(
    "INFO",
    "Password field still present after recheck, discarded submission",
    "复查时密码框仍在，放弃本次提交",
  ),
  "submission.noRequest": gate(
    "INFO",
    "No relevant request observed before timeout, evaluating submission",
    "等待超时未观察到相关请求，继续判断是否保存",
    "timeoutMs",
  ),
  "submission.timeout": gate(
    "WARN",
    "Request or navigation wait expired, evaluating submission",
    "等待请求或跳转超时，继续判断是否保存",
    "timeoutMs",
  ),
  "submission.settled": gate(
    "TRACE",
    "Request settled, evaluating submission",
    "请求结束，开始判断是否保存",
  ),
  "submission.navigation": gate(
    "TRACE",
    "Navigation check complete, evaluating submission",
    "页面跳转检查结束，开始判断是否保存",
  ),
  "submission.failed": gate(
    "ERROR",
    "Deferred submission evaluation failed",
    "延迟处理提交时出错",
  ),
  "save.tooLong": submitted(
    "WARN",
    "Submitted fields exceed length limits",
    "提交字段超过长度限制",
  ),
  "save.disabled": submitted(
    "INFO",
    "Site disabled, skipped save evaluation",
    "站点已禁用，跳过保存判断",
  ),
  "save.paused": submitted(
    "INFO",
    "Site paused, skipped save evaluation",
    "站点已暂停，跳过保存判断",
  ),
  "save.usernameStep": submitted(
    "INFO",
    "Remembered username for the next sign-in step",
    "已为下一步登录记住用户名",
  ),
  "save.noPassword": submitted(
    "INFO",
    "No password available to save",
    "没有可保存的密码",
  ),
  "save.promptsOff": submitted(
    "INFO",
    "Save and update prompts disabled for this site",
    "本站已关闭保存和更新提示",
  ),
  "save.appendedCode": submitted(
    "INFO",
    "Skipped a filled password with an appended code",
    "已填密码后附有验证码，跳过保存",
  ),
  "save.vaults": submitted(
    "DEBUG",
    "Checked eligible vaults for this submission",
    "检查本次提交可用的密码库",
    "vaults",
    "ready",
    "locked",
    "hasUsername",
    "newPassword",
  ),
  "save.noWritableVault": submitted(
    "INFO",
    "No ready vault or writable locked vault",
    "没有就绪的密码库，也没有解锁后可写的密码库",
  ),
  "save.noAccount": decision(
    "INFO",
    "Could not identify an account for the submission",
    "无法确定本次提交对应的账号",
  ),
  "save.lookupFailed": group(
    __KEYWARD_DEBUG__
      ? "background/save-decision.ts · findExisting"
      : undefined,
  )(
    "WARN",
    "Existing login lookup failed, continuing evaluation",
    "检查已有登录项失败，继续判断",
    "kind",
  ),
  "save.sameInput": decision(
    "INFO",
    "Current and new passwords are identical, skipped unnamed account update",
    "当前密码与新密码相同，跳过未指定账号的更新",
  ),
  "save.unchanged": decision(
    "INFO",
    "A vault already holds this login unchanged",
    "已有相同登录项，无需保存",
  ),
  "save.unverified": decision(
    "INFO",
    "Could not compare the existing password, skipped update",
    "无法比较已有密码，跳过更新",
  ),
  "save.readOnly": decision(
    "INFO",
    "Matching logins are read-only",
    "匹配的登录项均不可编辑",
  ),
  "save.createOff": decision(
    "INFO",
    "New login prompts disabled for this site",
    "本站已关闭新增登录项提示",
  ),
  "save.updateOff": decision(
    "INFO",
    "Update prompts disabled for this site",
    "本站已关闭更新提示",
  ),
  "save.noTarget": decision(
    "INFO",
    "No eligible destination for a new login",
    "没有可保存新登录项的目标密码库",
  ),
  "save.offer": group(
    __KEYWARD_DEBUG__
      ? "background/save-prompt.ts · openPromptSession"
      : undefined,
  )("INFO", "Created a prompt session", "已创建提示会话", "mode", "matches"),
  "prompt.otherSite": prompt(
    "INFO",
    "Top page unavailable or on another site, withheld prompt",
    "顶层页面不可用或站点已变化，暂不展示提示",
  ),
  "prompt.saving": prompt(
    "DEBUG",
    "Save in progress, deferred prompt display",
    "正在保存，延后显示提示",
  ),
  "prompt.deliveryFailed": prompt(
    "WARN",
    "Could not deliver the prompt to the top frame",
    "保存提示未能送达顶层页面",
  ),
  "save.joined": write(
    "INFO",
    "Joined an existing save for this tab",
    "复用当前标签页正在进行的保存",
  ),
  "save.partial": write(
    "WARN",
    "Some destinations succeeded, retained the rest for retry",
    "部分目标已成功，保留其余目标供重试",
    "vaults",
    "items",
  ),
  "save.unconfirmed": write(
    "WARN",
    "Vault did not confirm the update",
    "密码库未确认更新",
    "kind",
  ),
  "save.skipWritten": write(
    "INFO",
    "Skipped destinations already saved on a previous attempt",
    "跳过上次已保存的目标",
    "vaults",
  ),
  "save.deferred": unlock(
    "INFO",
    "Waiting for the selected vault to unlock",
    "等待所选密码库解锁",
    "kind",
  ),
  "save.resume": group(
    __KEYWARD_DEBUG__
      ? "background/locked-save.ts · finishPendingSave"
      : undefined,
  )(
    "INFO",
    "Vault unlocked, resuming pending save",
    "密码库已解锁，继续待处理的保存",
  ),
  "save.resumeFailed": group(
    __KEYWARD_DEBUG__
      ? "background/locked-save.ts · finishPendingSave"
      : undefined,
  )(
    "ERROR",
    "Deferred save failed, returning to prompt",
    "解锁后保存失败，返回提示",
  ),
} as const

export type LogMessage = keyof typeof LOG_EVENTS
export type EventDetails<K extends LogMessage> = Pick<
  ActivityStats,
  EventField
> &
  Partial<
    Record<Exclude<EventField, (typeof LOG_EVENTS)[K]["fields"][number]>, never>
  > &
  Pick<LogEntry, "httpStatus" | "error">
export function knownMessage(operation: string): operation is LogMessage {
  return Object.hasOwn(LOG_EVENTS, operation)
}

export function eventFields(operation: LogMessage, fields?: ActivityStats) {
  const keys = LOG_EVENTS[operation].fields
  if (!fields || !keys.length) return
  const params: ActivityStats = {}
  for (const key of keys) {
    const value = fields[key]
    if (value !== undefined) Object.assign(params, { [key]: value })
  }
  return params
}

const probes = new Set([
  "fieldInfo",
  "fillsPassword",
  "inspectField",
  "menu.resize",
  "prompt.resize",
  "config.changed",
  "panel.changed",
  "content.ready",
  "content.expectSubmission",
])

export function logLevel(entry: LogEntry): LogLevel {
  if (entry.level) return entry.level
  const { result, status } = entry
  if (status === "error" || result?.failed || result?.hasError) return "ERROR"
  if (
    (entry.operation === "fill" &&
      (result?.booleanResult === false ||
        result?.fillOutcome === "passwordUnavailable")) ||
    result?.codeLookupFailed ||
    result?.invalidEntries ||
    result?.portCollisions ||
    result?.unreadable ||
    result?.cachedUnreadable ||
    (result?.skippedHosts && result.hosts === 0) ||
    (result?.portMismatches && result.matches === 0) ||
    result?.phase === "unavailable" ||
    (entry.operation === "vault.match" && result?.queried === 0)
  )
    return "WARN"
  if (
    knownStep(entry.operation) ||
    status === "pending" ||
    entry.params?.passive ||
    entry.params?.statusOnly ||
    probes.has(entry.operation)
  )
    return "TRACE"
  return "INFO"
}

export const VAULT_STEPS = {
  "vault.readUsername": ["Read username", "读取用户名"],
  "vault.readCredential": ["Read login from vault", "从密码库读取登录凭据"],
  "vault.readCode": ["Read verification code", "读取验证码"],
  "vault.saveLogin": ["Saved login", "已保存登录项"],
  "vault.updateLogin": ["Update request completed", "更新请求已完成"],
  "vault.unlockForSave": ["Unlocked vault for saving", "已解锁目标密码库"],
} as const
export type VaultStep = keyof typeof VAULT_STEPS

/** Only these named internal operations can appear in a shared report. */
function steps(
  source: "apple" | "bitwarden" | "background",
  location: string | undefined,
) {
  return (en: string, zh: string) => ({
    source,
    location,
    en,
    zh,
  })
}
const passwordsStep = steps(
  "apple",
  __KEYWARD_DEBUG__
    ? "lib/providers/apple/apple-provider.ts · AppleProvider"
    : undefined,
)
const pairingStep = steps(
  "apple",
  __KEYWARD_DEBUG__
    ? "lib/providers/apple/helper-session.ts · HelperSession"
    : undefined,
)
const syncStep = steps(
  "bitwarden",
  __KEYWARD_DEBUG__
    ? "lib/providers/bitwarden/vault-cache.ts · VaultCache"
    : undefined,
)
const accountStep = steps(
  "bitwarden",
  __KEYWARD_DEBUG__
    ? "lib/providers/bitwarden/bitwarden-provider.ts · BitwardenProvider"
    : undefined,
)
const sessionStep = steps(
  "bitwarden",
  __KEYWARD_DEBUG__
    ? "lib/providers/bitwarden/account-session.ts · AccountSessions"
    : undefined,
)
const signInStep = steps(
  "bitwarden",
  __KEYWARD_DEBUG__
    ? "lib/providers/bitwarden/sign-in.ts · SignInFlow"
    : undefined,
)
const providerStep = steps(
  "background",
  __KEYWARD_DEBUG__ ? "background/providers.ts · Providers" : undefined,
)
const promptStep = steps(
  "background",
  __KEYWARD_DEBUG__
    ? "background/passkey-prompt.ts · PasskeyPrompt"
    : undefined,
)

export const TRACE_STEPS = {
  "passwords.details": passwordsStep("Check login details", "核对登录项详情"),
  "helper.checkSetup": pairingStep("Check helper setup", "检查助手配置"),
  "passwords.offer": passwordsStep(
    "Request and verify save",
    "请求并核对保存结果",
  ),
  "helper.connect": pairingStep("Connect to Passwords", "连接 Passwords 助手"),
  "helper.startPairing": pairingStep("Start pairing", "发起配对"),
  "helper.submitCode": pairingStep("Verify pairing code", "校验配对码"),
  "auth.signIn": signInStep("Password sign-in", "主密码登录"),
  "auth.passkeyChallenge": signInStep(
    "Request passkey challenge",
    "请求通行密钥挑战",
  ),
  "auth.signInWithPasskey": signInStep("Passkey sign-in", "通行密钥登录"),
  "auth.securityKeyChallenge": signInStep(
    "Request security key challenge",
    "请求安全密钥挑战",
  ),
  "auth.sendEmailCode": signInStep("Request email code", "请求邮箱验证码"),
  "auth.submitSecondStep": signInStep("Verify second factor", "完成二次验证"),
  "session.establish": sessionStep("Save account session", "保存账户会话"),
  "session.refreshAccessToken": sessionStep(
    "Check session token",
    "检查会话令牌",
  ),
  "account.unlock": accountStep("Unlock with master password", "用主密码解锁"),
  "account.unlockWithPasskey": accountStep(
    "Unlock with passkey",
    "用通行密钥解锁",
  ),
  "account.lock": accountStep("Lock account", "锁定账户"),
  "account.lockAll": accountStep("Lock all accounts", "锁定所有账户"),
  "account.signOut": accountStep("Sign out", "退出账户"),
  "account.syncAll": accountStep("Sync unlocked accounts", "同步已解锁账户"),
  "sync.fetch": syncStep("Download and store snapshot", "下载并保存密码库快照"),
  "sync.refreshIfChanged": syncStep("Check remote revision", "检查远端版本"),
  "sync.applyChange": syncStep("Apply item change", "更新本地快照"),
  "cache.open": syncStep("Open vault snapshot", "打开密码库快照"),
  "account.pageItem": accountStep(
    "Resolve login and access",
    "核对登录项及访问权限",
  ),
  "account.noteEntry": accountStep(
    "Resolve secure note",
    "核对安全笔记及访问权限",
  ),
  "account.passReprompt": accountStep(
    "Recheck master password",
    "重新验证主密码",
  ),
  "account.changeCollection": accountStep(
    "Update collection membership",
    "更新集合归属",
  ),
  "account.saveNewItem": accountStep(
    "Check and create item",
    "检查重复并创建项目",
  ),
  "account.changedOnServer": accountStep(
    "Verify remote update",
    "核对远端更新",
  ),
  "account.write": accountStep("Write vault changes", "提交密码库更改"),
  "providers.allItems": providerStep("List vault contents", "加载密码库内容"),
  "providers.codeLoginsForPage": providerStep(
    "Match code accounts",
    "匹配验证码账户",
  ),
  "providers.securityAudit": providerStep(
    "Check vault items",
    "检查密码库项目",
  ),
  "providers.passkeysForPage": providerStep("Match passkeys", "匹配通行密钥"),
  "providers.passkeySaveTargets": providerStep(
    "Find passkey destinations",
    "查询通行密钥保存位置",
  ),
  "providers.signPasskey": providerStep(
    "Sign with passkey",
    "使用通行密钥签名",
  ),
  "providers.createPasskey": providerStep("Create passkey", "创建通行密钥"),
  "passkey.prepare": promptStep("Resolve passkey request", "处理通行密钥请求"),
} as const
export type TraceStep = keyof typeof TRACE_STEPS
export function knownStep(operation: string): operation is TraceStep {
  return Object.hasOwn(TRACE_STEPS, operation)
}
