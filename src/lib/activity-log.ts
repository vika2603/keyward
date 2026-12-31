import type { Activity, ActivityStats, LogEntry } from "./diagnostics"

import type { LogLevel } from "./log-settings"

// Each decision event specifies the only fields it may collect or share.
// Free-form strings (including locally visible identifiers) are never valid event fields.
type EventKey = {
  [K in keyof ActivityStats]-?: string extends ActivityStats[K] ? never : K
}[keyof ActivityStats]

function group(
  location: string | undefined,
  channel: Activity["channel"] = "worker",
  source = "background",
) {
  const atLevel =
    (level: LogLevel) =>
    <const Fields extends readonly EventKey[] = []>(
      en: string,
      zh: string,
      fields?: Fields,
    ) => ({ channel, source, level, en, zh, fields: fields ?? [], location })
  return {
    trace: atLevel("TRACE"),
    debug: atLevel("DEBUG"),
    info: atLevel("INFO"),
    warn: atLevel("WARN"),
    error: atLevel("ERROR"),
  }
}

// Keep source paths out of release bundles. Events and trace steps share these locations.
const at = __KEYWARD_DEBUG__
  ? {
      watchToolbar: "background/toolbar.ts · watchToolbar",
      VaultCache: "lib/providers/bitwarden/vault-cache.ts · VaultCache",
      frameAllowed: "background/autofill.ts · frameAllowed",
      contentConfig: "background/autofill.ts · contentConfig",
      menuState: "background/menu-state.ts · menuState",
      fillFirst: "background/fill-shortcut.ts · fillFirst",
      fillLogin: "background/autofill.ts · fillLogin",
      fillOneField: "background/autofill.ts · fillOneField",
      SubmissionGate: "background/submission-gate.ts · SubmissionGate",
      onSubmitted: "background/save-prompt.ts · onSubmitted",
      evaluateReadySubmission:
        "background/save-decision.ts · evaluateReadySubmission",
      showPrompt: "background/save-prompt.ts · showPrompt",
      confirmPrompt: "background/save-prompt.ts · confirmPrompt",
      unlockAndSavePrompt: "background/locked-save.ts · unlockAndSavePrompt",
      matchingLogins: "lib/providers/bitwarden/vault-cache.ts · matchingLogins",
      connect: "background/handlers/menu.ts · menu.connect",
      HelperPort: "lib/providers/apple/helper-port.ts · HelperPort",
      helperList:
        "lib/providers/apple/helper-listings.ts · HelperListings.list",
      listForPage: "lib/providers/apple/apple-provider.ts · listForPage",
      HelperSession: "lib/providers/apple/helper-session.ts · HelperSession",
      appleLogins: "lib/providers/apple/apple-provider.ts · logins",
      bitwardenLogins: "lib/providers/bitwarden/bitwarden-provider.ts · logins",
      appleChanged: "background/index.ts · apple.helper.onChange",
      vaultChanged: "background/index.ts · bitwarden.onChange",
      restore: "lib/diagnostics.ts · restore",
      allowedPage: "background/autofill.ts · allowedPage",
      fillableDocument: "background/autofill.ts · fillableDocument",
      hasNoPasswordField: "background/autofill.ts · hasNoPasswordField",
      checkTransport: "background/autofill.ts · checkTransport",
      sendToChecked: "background/autofill.ts · sendToChecked",
      fillField: "background/autofill.ts · fillOneField / fillCode",
      findExisting: "background/save-decision.ts · findExisting",
      openPromptSession: "background/save-prompt.ts · openPromptSession",
      finishPendingSave: "background/locked-save.ts · finishPendingSave",
      AppleProvider: "lib/providers/apple/apple-provider.ts · AppleProvider",
      BitwardenProvider:
        "lib/providers/bitwarden/bitwarden-provider.ts · BitwardenProvider",
      AccountSessions:
        "lib/providers/bitwarden/account-session.ts · AccountSessions",
      SignInFlow: "lib/providers/bitwarden/sign-in.ts · SignInFlow",
      Providers: "background/providers.ts · Providers",
      PasskeyPrompt: "background/passkey-prompt.ts · PasskeyPrompt",
    }
  : undefined

const toolbar = group(at?.watchToolbar, "worker", "toolbar")
const sync = group(at?.VaultCache, "worker", "bitwarden")
const frame = group(at?.frameAllowed, "page")
const config = group(at?.contentConfig, "page")
const menu = group(at?.menuState, "match")
const shortcut = group(at?.fillFirst, "page")
const fill = group(at?.fillLogin, "page")
const field = group(at?.fillOneField, "page")
const gate = group(at?.SubmissionGate)
const submitted = group(at?.onSubmitted)
const decision = group(at?.evaluateReadySubmission)
const prompt = group(at?.showPrompt)
const write = group(at?.confirmPrompt)
const unlock = group(at?.unlockAndSavePrompt)

const cache = group(at?.matchingLogins, "match", "bitwarden")

const pairing = group(at?.connect)
const nativePort = group(at?.HelperPort, "apple")
const listing = group(at?.helperList, "match", "apple")
const appleMatch = group(at?.listForPage, "match", "apple")
const handshake = group(at?.HelperSession, "apple")
const appleLogins = group(at?.appleLogins, "match", "apple")
const documentCheck = group(at?.fillableDocument, "page")
const delivery = group(at?.sendToChecked, "page")
const deferredSave = group(at?.finishPendingSave)

export const LOG_EVENTS = {
  "apple.send": nativePort.trace("Sending helper request", "向助手发送请求", [
    "cmd",
    "tagged",
    "pendingRequests",
  ]),
  "apple.reply": nativePort.trace(
    "Matched helper reply to request",
    "助手回复已关联到请求",
    ["cmd", "replyMatch", "pendingRequests"],
  ),
  "apple.unmatched": nativePort.trace(
    "Dropped reply without a waiting request",
    "没有对应的等待请求，已忽略回复",
    ["cmd", "tagged", "pendingRequests"],
  ),
  "apple.challenge": handshake.trace(
    "Requesting a pairing code",
    "向助手请求配对码",
    ["restart"],
  ),
  "apple.verify": handshake.trace("Verifying pairing", "正在验证配对"),
  "apple.list": listing.trace("Requested a new listing", "向助手发起列表查询", [
    "kind",
  ]),
  "apple.join": listing.trace(
    "Joined a pending listing",
    "复用进行中的列表查询",
    ["kind"],
  ),
  "apple.cached": listing.trace(
    "Reused a recent listing",
    "复用最近的列表结果",
    ["kind"],
  ),
  "apple.hosts": appleMatch.trace(
    "Selected hosts for lookup",
    "已选择查询域名",
    ["hosts", "skippedHosts"],
  ),
  "apple.merge": appleMatch.trace(
    "Filtered and merged logins",
    "已按站点筛选并合并登录项",
    ["candidates", "siteFiltered", "duplicates", "matches"],
  ),
  "apple.codes": appleLogins.trace(
    "Checked code availability for logins",
    "已检查登录项的验证码可用性",
    ["items", "withCodes", "codeLookupFailed"],
  ),
  "apple.skipCodes": appleLogins.trace(
    "Skipped code listing for this request",
    "本次请求跳过验证码查询",
    ["withoutCodes"],
  ),
  "pairing.panel": pairing.info(
    "Opened pairing in the current side panel",
    "在当前侧边栏中配对",
  ),
  "pairing.popup": pairing.info(
    "No side panel accepted pairing, requested the popup",
    "当前窗口没有侧边栏接收配对，转至弹窗",
  ),
  "match.cache": cache.trace("Checking cached logins", "从内存缓存检查登录项", [
    "candidates",
  ]),
  "match.snapshot": cache.trace(
    "Checking addresses from the local snapshot",
    "从本地快照检查登录地址",
    ["candidates"],
  ),
  "match.rule": group(at?.bitwardenLogins, "match", "bitwarden").trace(
    "Checked saved addresses by rule",
    "按规则检查已保存的地址",
    ["matchRule", "checks", "matches"],
  ),
  "toolbar.reuse": toolbar.trace(
    "Reused matches for the active tab",
    "复用当前标签页的匹配结果",
  ),
  "toolbar.superseded": toolbar.trace(
    "A newer tab refresh replaced this lookup",
    "标签页再次刷新，忽略上一次查询结果",
  ),
  "apple.phase": group(at?.appleChanged, "apple", "helper").info(
    "Apple Passwords session changed",
    "Apple 密码会话状态变化",
    ["phase", "problem", "hasError"],
  ),
  "vault.locked": group(at?.vaultChanged, "worker", "bitwarden").info(
    "Vault locked",
    "密码库已锁定",
  ),
  "sync.joined": sync.debug(
    "Joined a sync already in progress",
    "复用正在进行的同步",
  ),
  "sync.retry": sync.info(
    "Items changed during download, retrying sync",
    "下载时条目发生变化，重新同步",
  ),
  "sync.unchanged": sync.debug(
    "Server revision is unchanged, skipped download",
    "服务器版本未变，跳过下载",
  ),
  "sync.fallback": sync.warn(
    "Revision check unavailable, requesting full sync",
    "无法检查服务器版本，改为完整同步",
  ),
  "sync.failed": sync.error(
    "Background refresh failed, kept the local copy",
    "后台刷新失败，保留本地副本",
  ),
  "worker.restart": group(at?.restore).info(
    "Background worker restarted",
    "扩展后台已重启",
  ),
  "frame.siteDisabled": frame.info(
    "Filling disabled by the frame’s site rule",
    "当前框架的站点规则已关闭填充",
  ),
  "frame.paused": frame.info("Filling paused for this site", "本站已暂停填充"),
  "frame.topDisabled": frame.info(
    "Filling disabled by the top page’s site rule",
    "顶层页面的站点规则已关闭填充",
  ),
  "frame.crossSite": frame.info(
    "Site rule blocks cross-site frame filling",
    "站点规则禁止跨站框架填充",
  ),
  "frame.topMissing": frame.warn(
    "Top page unavailable, cross-site filling disabled",
    "无法读取顶层页面，且未启用跨站填充",
  ),
  "frame.unavailable": group(at?.allowedPage, "page").warn(
    "Frame has no accessible web page",
    "无法获取框架的网页地址",
  ),
  "frame.noVault": config.info(
    "No eligible vault for this frame",
    "当前框架没有可用的密码库",
    ["configured", "excluded"],
  ),
  "frame.menuOff": config.info(
    "Site rule disables the field menu",
    "站点规则关闭了输入框菜单",
  ),
  "menu.localOnly": menu.debug(
    "Generating a suggestion locally, skipped vault lookup",
    "本地生成注册建议，本次未查库",
  ),
  "menu.otherOrigin": menu.info(
    "Hid logins in a cross-origin registration frame",
    "跨源注册框架不展示登录项",
  ),
  "shortcut.noTab": shortcut.warn(
    "No active tab for the fill shortcut",
    "快捷填充未找到活动标签页",
  ),
  "shortcut.noField": shortcut.info(
    "No frame reported a login field",
    "没有框架返回可填充的登录字段",
    ["frames", "failed"],
  ),
  "shortcut.target": shortcut.debug(
    "Selected a frame for shortcut filling",
    "已选定快捷填充的目标框架",
    ["frames", "isTopFrame"],
  ),
  "shortcut.noDocument": shortcut.warn(
    "Selected document is no longer available",
    "选中的目标文档已不可用",
  ),
  "shortcut.noLogin": shortcut.info(
    "No login available for the selected field",
    "目标字段没有可填充的登录项",
  ),
  "shortcut.cycle": shortcut.info(
    "Cycling through matching logins, auto-submit disabled",
    "轮换匹配的登录项，停用自动提交",
    ["matches"],
  ),
  "menu.ready": menu.trace("Prepared menu choices", "已整理菜单候选项", [
    "kind",
    "vaults",
    "matches",
    "passkeys",
    "hasPreferredLogin",
  ]),
  "fill.target": documentCheck.trace(
    "Verified target document and vault eligibility",
    "已核对目标文档和可用密码库",
    ["isTopFrame", "https"],
  ),
  "fill.vaultExcluded": documentCheck.warn(
    "Selected vault is no longer eligible for this page",
    "所选密码库已不适用于当前页面",
  ),
  "fill.usernameOnly": fill.info(
    "Page reported no fillable password field, filling username only",
    "页面未报告可填充的密码框，仅填充用户名",
  ),
  "fill.usernameFirst": fill.debug(
    "Sending username before requesting the password",
    "先发送用户名，再向密码库请求密码",
  ),
  "fill.probeFailed": group(at?.hasNoPasswordField, "page").warn(
    "Password field probe failed, continuing with the normal fill",
    "密码框探测失败，继续常规填充",
  ),
  "fill.insecure": group(at?.checkTransport, "page").warn(
    "Blocked an HTTPS login on an HTTP page",
    "已阻止在 HTTP 页面填充 HTTPS 登录项",
  ),
  "fill.changeActive": fill.info(
    "Password change in progress, skipped auto-submit",
    "正在修改密码，跳过自动提交",
  ),
  "fill.deliver": fill.trace(
    "Sending login to the checked document",
    "向已核验的文档发送登录项",
    ["autoSubmit", "fieldCount"],
  ),
  "fill.declined": delivery.warn(
    "Target document returned false for the fill",
    "目标文档返回填充未完成",
  ),
  "fill.navigated": delivery.warn(
    "Document changed before delivery completed",
    "填充消息送达前文档已切换",
  ),
  "fill.noTarget": field.info(
    "No eligible field at the selected position",
    "所选位置没有可填充字段",
  ),
  "fill.noMatch": field.warn(
    "Selected login no longer matches the page",
    "选中的登录项已不匹配页面",
  ),
  "fill.empty": field.info(
    "Selected login has no value for this field",
    "所选登录项的目标字段为空",
    ["kind"],
  ),
  "fill.paused": group(at?.fillField, "page").info(
    "Filling paused while waiting for the vault",
    "等待密码库期间已暂停填充",
  ),
  "submission.noPage": gate.warn(
    "Submission page unavailable, skipped evaluation",
    "无法获取提交页面，跳过保存判断",
  ),
  "submission.wait": gate.trace(
    "Waiting for a relevant request or navigation",
    "等待相关请求或页面跳转",
    ["timeoutMs"],
  ),
  "submission.replaced": gate.debug(
    "A newer submission replaced this one",
    "已有新提交，忽略上一次提交",
  ),
  "submission.cancelled": gate.info(
    "Cancelled pending submission",
    "已取消等待中的提交",
  ),
  "submission.http": gate.warn(
    "HTTP error on a related request, discarded submission",
    "相关请求返回 HTTP 错误，放弃本次提交",
  ),
  "submission.network": gate.warn(
    "Related request failed, discarded submission",
    "相关请求网络失败，放弃本次提交",
  ),
  "submission.hold": gate.trace(
    "Page asks for a password again, waiting to recheck",
    "页面再次要求输入密码，等待复查",
    ["timeoutMs"],
  ),
  "submission.retry": gate.info(
    "Password field still present after recheck, discarded submission",
    "复查时密码框仍在，放弃本次提交",
  ),
  "submission.noRequest": gate.info(
    "No relevant request observed before timeout, evaluating submission",
    "等待超时未观察到相关请求，继续判断是否保存",
    ["timeoutMs"],
  ),
  "submission.timeout": gate.warn(
    "Request or navigation wait expired, evaluating submission",
    "等待请求或跳转超时，继续判断是否保存",
    ["timeoutMs"],
  ),
  "submission.settled": gate.trace(
    "Request settled, evaluating submission",
    "请求结束，开始判断是否保存",
  ),
  "submission.navigation": gate.trace(
    "Navigation check complete, evaluating submission",
    "页面跳转检查结束，开始判断是否保存",
  ),
  "submission.failed": gate.error(
    "Deferred submission evaluation failed",
    "延迟处理提交时出错",
  ),
  "save.tooLong": submitted.warn(
    "Submitted fields exceed length limits",
    "提交字段超过长度限制",
  ),
  "save.disabled": submitted.info(
    "Site disabled, skipped save evaluation",
    "站点已禁用，跳过保存判断",
  ),
  "save.paused": submitted.info(
    "Site paused, skipped save evaluation",
    "站点已暂停，跳过保存判断",
  ),
  "save.usernameStep": submitted.info(
    "Remembered username for the next sign-in step",
    "已为下一步登录记住用户名",
  ),
  "save.noPassword": submitted.info(
    "No password available to save",
    "没有可保存的密码",
  ),
  "save.promptsOff": submitted.info(
    "Save and update prompts disabled for this site",
    "本站已关闭保存和更新提示",
  ),
  "save.appendedCode": submitted.info(
    "Skipped a filled password with an appended code",
    "已填密码后附有验证码，跳过保存",
  ),
  "save.vaults": submitted.debug(
    "Checked eligible vaults for this submission",
    "检查本次提交可用的密码库",
    ["vaults", "ready", "locked", "hasUsername", "newPassword"],
  ),
  "save.noWritableVault": submitted.info(
    "No ready vault or writable locked vault",
    "没有就绪的密码库，也没有解锁后可写的密码库",
  ),
  "save.noAccount": decision.info(
    "Could not identify an account for the submission",
    "无法确定本次提交对应的账号",
  ),
  "save.lookupFailed": group(at?.findExisting).warn(
    "Existing login lookup failed, continuing evaluation",
    "检查已有登录项失败，继续判断",
    ["kind"],
  ),
  "save.sameInput": decision.info(
    "Current and new passwords are identical, skipped unnamed account update",
    "当前密码与新密码相同，跳过未指定账号的更新",
  ),
  "save.unchanged": decision.info(
    "A vault already holds this login unchanged",
    "已有相同登录项，无需保存",
  ),
  "save.unverified": decision.info(
    "Could not compare the existing password, skipped update",
    "无法比较已有密码，跳过更新",
  ),
  "save.readOnly": decision.info(
    "Matching logins are read-only",
    "匹配的登录项均不可编辑",
  ),
  "save.createOff": decision.info(
    "New login prompts disabled for this site",
    "本站已关闭新增登录项提示",
  ),
  "save.updateOff": decision.info(
    "Update prompts disabled for this site",
    "本站已关闭更新提示",
  ),
  "save.noTarget": decision.info(
    "No eligible destination for a new login",
    "没有可保存新登录项的目标密码库",
  ),
  "save.offer": group(at?.openPromptSession).info(
    "Created a prompt session",
    "已创建提示会话",
    ["mode", "matches"],
  ),
  "prompt.otherSite": prompt.info(
    "Top page unavailable or on another site, withheld prompt",
    "顶层页面不可用或站点已变化，暂不展示提示",
  ),
  "prompt.saving": prompt.debug(
    "Save in progress, deferred prompt display",
    "正在保存，延后显示提示",
  ),
  "prompt.deliveryFailed": prompt.warn(
    "Could not deliver the prompt to the top frame",
    "保存提示未能送达顶层页面",
  ),
  "save.joined": write.info(
    "Joined an existing save for this tab",
    "复用当前标签页正在进行的保存",
  ),
  "save.partial": write.warn(
    "Some destinations succeeded, retained the rest for retry",
    "部分目标已成功，保留其余目标供重试",
    ["vaults", "items"],
  ),
  "save.unconfirmed": write.warn(
    "Vault did not confirm the update",
    "密码库未确认更新",
    ["kind"],
  ),
  "save.skipWritten": write.info(
    "Skipped destinations already saved on a previous attempt",
    "跳过上次已保存的目标",
    ["vaults"],
  ),
  "save.deferred": unlock.info(
    "Waiting for the selected vault to unlock",
    "等待所选密码库解锁",
    ["kind"],
  ),
  "save.resume": deferredSave.info(
    "Vault unlocked, resuming pending save",
    "密码库已解锁，继续待处理的保存",
  ),
  "save.resumeFailed": deferredSave.error(
    "Deferred save failed, returning to prompt",
    "解锁后保存失败，返回提示",
  ),
} as const

export type LogMessage = keyof typeof LOG_EVENTS
type EventField = (typeof LOG_EVENTS)[LogMessage]["fields"][number]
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
const passwordsStep = steps("apple", at?.AppleProvider)
const pairingStep = steps("apple", at?.HelperSession)
const syncStep = steps("bitwarden", at?.VaultCache)
const accountStep = steps("bitwarden", at?.BitwardenProvider)
const sessionStep = steps("bitwarden", at?.AccountSessions)
const signInStep = steps("bitwarden", at?.SignInFlow)
const providerStep = steps("background", at?.Providers)
const promptStep = steps("background", at?.PasskeyPrompt)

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
