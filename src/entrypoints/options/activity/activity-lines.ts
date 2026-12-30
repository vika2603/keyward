import {
  knownMessage,
  knownStep,
  LOG_EVENTS,
  logLevel,
  TRACE_STEPS,
  VAULT_STEPS,
  type VaultStep,
} from "@/lib/activity-log"
import type { ActivityStats, LogEntry } from "@/lib/diagnostics"
import type { Language } from "@/lib/i18n/language"
import { QueryStatus } from "@/lib/providers/apple/protocol"

export { logLevel }

/** Compact cross-reference. Keep the parent's own status separate from the child outcome. */
export function findingLabel(entry: LogEntry, language: Language) {
  const { result, httpStatus } = entry
  const zh = language === "zh-CN"
  if (httpStatus && httpStatus >= 400)
    return `${entry.operation} HTTP ${httpStatus}`
  if (knownMessage(entry.operation)) return activitySummary(entry, language)
  if (entry.error) return `${entry.operation} · ${entry.error}`
  if (result?.portCollisions)
    return zh ? "不同端口被合并" : "Different ports merged"
  if (result?.portMismatches)
    return zh ? "主机相同，端口不符" : "Host matched, port differed"
  if (result?.invalidEntries)
    return zh ? "助手返回异常条目" : "Malformed helper entries"
  if (result?.duplicates)
    return zh ? `合并 ${result.duplicates} 条` : `${result.duplicates} merged`
  if (result?.siteFiltered)
    return zh ? "等效域名过滤" : "Equivalent site filter"
  if (result?.siteQuery === false)
    return zh ? "跳过 Apple 查询" : "Apple lookup skipped"
  if (result?.unreadable || result?.cachedUnreadable)
    return zh ? "有不可读的登录项" : "Unreadable logins"
  if (result?.codeLookupFailed)
    return zh ? "验证码查询失败" : "Code lookup failed"
  return activitySummary(entry, language)
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function quantity(value: number, singular: string, plural = `${singular}s`) {
  return `${value} ${value === 1 ? singular : plural}`
}

function matches(value: number, zh: boolean) {
  return zh ? `匹配 ${value} 条` : quantity(value, "match", "matches")
}

/** Explain only decisions observed in this lookup. A zero match count alone has no cause. */
function lookupSummary(result: ActivityStats, zh: boolean) {
  if (result.siteQuery === false)
    return zh
      ? "搜索词不是网站地址，未查询 Apple 助手"
      : "Not a site address, skipped Apple helper"
  const steps: string[] = []
  if (result.hosts === 0 && result.skippedHosts)
    steps.push(
      zh
        ? "不支持该主机名，未发送登录查询"
        : "Unsupported host, skipped login lookup",
    )
  if (count(result.listed))
    steps.push(
      zh
        ? `助手返回 ${result.listed} 条`
        : `Helper returned ${quantity(result.listed, "entry", "entries")}`,
    )
  if (typeof result.cacheHit === "boolean") {
    const cached = zh ? "内存缓存" : "Cached items"
    const snapshot = zh ? "本地快照" : "Local snapshot"
    steps.push(result.cacheHit ? cached : snapshot)
    if (count(result.candidates))
      steps.push(
        zh
          ? `候选 ${result.candidates} 条`
          : quantity(result.candidates, "candidate"),
      )
  }
  if (result.invalidEntries)
    steps.push(
      zh
        ? `忽略 ${result.invalidEntries} 条格式异常记录`
        : `${result.invalidEntries} malformed, skipped`,
    )
  if (result.neverSavedEntries)
    steps.push(
      zh
        ? `排除 ${result.neverSavedEntries} 条「永不保存」标记`
        : `${result.neverSavedEntries} never-save markers excluded`,
    )
  if (result.siteFiltered)
    steps.push(
      zh
        ? `等效域名不符，排除 ${result.siteFiltered} 条`
        : `${result.siteFiltered} outside the equivalent site`,
    )
  if (count(result.duplicates) && result.duplicates > 0)
    steps.push(
      zh
        ? `按用户名和主机合并了 ${result.duplicates} 条重复登录项`
        : `Merged ${quantity(result.duplicates, "duplicate login")} by username and host`,
    )
  if (result.portCollisions)
    steps.push(
      zh
        ? `其中 ${result.portCollisions} 条仅端口不同`
        : `${result.portCollisions} differed only by port`,
    )
  if (result.secondaryHostMatches)
    steps.push(
      zh
        ? `通过备用站点命中 ${result.secondaryHostMatches} 条`
        : `${result.secondaryHostMatches} matched via another saved site`,
    )
  if (result.unreadable)
    steps.push(
      zh
        ? `${result.unreadable} 条读取失败`
        : `${result.unreadable} unreadable`,
    )
  if (result.cachedUnreadable)
    steps.push(
      zh
        ? `缓存缺少 ${result.cachedUnreadable} 条不可读记录`
        : `${result.cachedUnreadable} unreadable items absent from cache`,
    )
  if (result.portMismatches)
    steps.push(
      zh
        ? `${result.portMismatches} 条主机相同但端口不符`
        : `${result.portMismatches} same host, different port`,
    )
  if (result.matches === 0 && result.noAddresses)
    steps.push(
      zh
        ? `${result.noAddresses} 条未保存地址`
        : `${result.noAddresses} without saved URLs`,
    )
  if (result.matches === 0 && result.disabledLogins)
    steps.push(
      zh
        ? `${result.disabledLogins} 条已禁用匹配`
        : `${result.disabledLogins} with matching disabled`,
    )
  if (result.codeLookupFailed)
    steps.push(
      zh
        ? "验证码查询失败，保留登录项"
        : "Code lookup failed, kept login matches",
    )
  if (count(result.matches)) steps.push(matches(result.matches, zh))
  return steps.join(" · ")
}

const fillOutcomes = {
  inactive: ["Filling is inactive in the target frame", "目标框架未启用填充"],
  originChanged: [
    "Document origin changed, skipped fill",
    "文档来源已变化，跳过填充",
  ],
  sandboxed: ["Sandboxed frame, skipped fill", "沙箱框架禁止填充"],
  noAnchor: [
    "No login field to anchor the fill",
    "未找到用于定位表单的登录字段",
  ],
  noTargets: [
    "No username or password field in the selected form",
    "目标表单未找到用户名或密码框",
  ],
  blocked: [
    "Target fields are covered or not fillable",
    "目标字段被遮挡或不可填充",
  ],
  noValue: [
    "No supplied value matches a fillable field",
    "可填充的字段没有对应的值",
  ],
  passwordUnavailable: [
    "Filled username only, password field is covered or not fillable",
    "仅填入用户名，密码框被遮挡或不可填充",
  ],
  missingPassword: [
    "No password supplied, skipped auto-submit",
    "未提供密码，跳过自动提交",
  ],
  emptyFields: [
    "Another field is empty, skipped auto-submit",
    "仍有字段为空，跳过自动提交",
  ],
  submitAttempted: ["Attempted auto-submit", "已尝试自动提交"],
} satisfies Record<NonNullable<ActivityStats["fillOutcome"]>, [string, string]>

function pageSummary(operation: string, result: ActivityStats, zh: boolean) {
  const answer = result.booleanResult
  switch (operation) {
    case "content.init": {
      if (result.active === false)
        return zh ? "此页面未启用填充" : "Filling inactive on this page"
      if (result.active !== true)
        return zh ? "已读取页面配置" : "Read page settings"
      if (result.menuTrigger === "off")
        return zh
          ? "已启用填充，输入框菜单已关闭"
          : "Filling active, field menu disabled"
      if (result.menuTrigger === "focus")
        return zh
          ? "已启用填充，聚焦时打开菜单"
          : "Filling active, menu opens on focus"
      if (result.menuTrigger === "click")
        return zh
          ? "已启用填充，点击时打开菜单"
          : "Filling active, menu opens on click"
      return zh ? "已启用填充" : "Filling active"
    }
    case "content.ready":
      return zh ? "页面脚本已就绪" : "Content script ready"
    case "config.changed":
      return zh ? "已通知页面刷新配置" : "Sent settings change to page"
    case "content.openMenu":
      if (result.hasMenuToken === false)
        return zh ? "未返回菜单令牌" : "No menu token returned"
      return zh ? "已创建填充菜单会话" : "Started field menu session"
    case "content.closeMenu":
      if (result.dismissed === true)
        return zh ? "已关闭当前填充菜单" : "Closed the current field menu"
      if (result.dismissed === false)
        return zh
          ? "请求与当前菜单不匹配或菜单已关闭，已忽略"
          : "Ignored close request, menu changed or was already closed"
      return zh ? "已请求关闭填充菜单" : "Requested field menu dismissal"
    case "menu.close":
      return zh ? "已请求关闭填充菜单" : "Requested field menu dismissal"
    case "content.expectSubmission":
      return zh ? "等待表单提交" : "Expecting form submission"
    case "content.submitted":
      return zh ? "已收到表单提交" : "Received form submission"
    case "content.loginChoice":
      return zh ? "已收到登录方式选择" : "Received sign-in method selection"
    case "content.passkeyCreate":
    case "content.passkeyGet":
      switch (result.passkeyOutcome) {
        case "fallback":
          return zh
            ? "交由浏览器处理通行密钥"
            : "Handed passkey request to the browser"
        case "asserted":
          return zh ? "已完成通行密钥验证" : "Passkey assertion completed"
        case "created":
          return zh ? "已创建通行密钥" : "Passkey created"
        case "cancel":
          return zh ? "通行密钥请求已取消" : "Passkey request cancelled"
        case "error":
          return zh ? "通行密钥请求失败" : "Passkey request failed"
      }
      break
    case "content.passkeyCancel":
      return zh ? "已请求取消通行密钥操作" : "Requested passkey cancellation"
    case "content.hasCodes":
      if (answer === true)
        return zh ? "可显示验证码菜单" : "Code menu available"
      if (answer === false)
        return zh ? "验证码菜单不可用" : "Code menu unavailable"
      break
    case "content.codeCandidate":
      if (answer === true)
        return zh ? "检测到验证码设置链接" : "Detected code setup link"
      if (answer === false)
        return zh
          ? "未检测到有效的验证码设置链接"
          : "No valid code setup link detected"
      break
    case "fieldInfo":
      if (result.hasField === false)
        return zh ? "未检测到登录输入框" : "No login field detected"
      if (result.asksForPassword)
        return zh ? "密码输入框为空" : "Password field is empty"
      if (result.fillsPassword === false && result.hasField)
        return zh
          ? "检测到登录输入框，无可填充的密码框"
          : "Login field found, no fillable password field"
      if (result.hasField)
        return zh ? "检测到登录输入框" : "Login field detected"
      break
    case "fillsPassword":
      if (answer === true)
        return zh ? "可填充密码" : "Password field can be filled"
      if (answer === false)
        return zh ? "本次填充无需密码" : "No password needed for this fill"
      break
    case "fill":
    case "fillNew":
    case "fillField":
      if (result.fillOutcome && Object.hasOwn(fillOutcomes, result.fillOutcome))
        return fillOutcomes[result.fillOutcome][zh ? 1 : 0]
      if (answer === true) return zh ? "已填入页面" : "Filled the page"
      if (answer === false) return zh ? "未填入页面" : "Page was not filled"
      break
  }
  return ""
}

function appleSummary(result: ActivityStats, zh: boolean) {
  switch (result.problem) {
    case "notSetUp":
      return zh
        ? "尚未设置 Apple 密码助手"
        : "Apple Passwords helper is not set up"
    case "otherExtension":
      return zh
        ? "Apple 密码助手未授权此扩展"
        : "Apple Passwords helper does not allow this extension"
    case "helperStopped":
      return zh
        ? "Apple 密码助手未响应或已退出"
        : "Apple Passwords helper stopped or did not respond"
  }
  switch (result.phase) {
    case "disabled":
      return zh ? "Apple 密码已停用" : "Apple Passwords disabled"
    case "unavailable":
      return zh ? "Apple 密码助手不可用" : "Apple Passwords helper unavailable"
    case "connecting":
      return zh ? "正在连接 Apple 密码助手" : "Connecting to Apple Passwords"
    case "unpaired":
      return zh ? "Apple 密码尚未配对" : "Apple Passwords not paired"
    case "awaitingCode":
      return zh ? "等待输入配对码" : "Waiting for pairing code"
    case "paired":
      return zh ? "Apple 密码已配对" : "Apple Passwords paired"
  }
  if (result.queryStatus === QueryStatus.NoResults)
    return zh ? "助手未找到匹配项" : "Helper found no matches"
  if (result.queryStatus === QueryStatus.Success)
    return zh ? "助手查询成功" : "Helper query succeeded"
  return ""
}

/** Keep this independent of local labels, search terms and the raw field display. */
export function activitySummary(entry: LogEntry, language: Language): string {
  const zh = language === "zh-CN"
  const { operation, params, result = {} } = entry
  if (operation === "apple.merge" && params)
    return zh
      ? `候选 ${params.candidates} 条，过滤 ${params.siteFiltered} 条，合并 ${params.duplicates} 条，保留 ${params.matches} 条`
      : `${params.candidates} candidates, ${params.siteFiltered} filtered, ${params.duplicates} merged, ${params.matches} retained`
  if (operation === "apple.codes" && params?.codeLookupFailed)
    return zh
      ? "验证码查询失败，继续显示登录项"
      : "Code lookup failed, keeping logins"
  if (knownMessage(operation)) return LOG_EVENTS[operation][zh ? "zh" : "en"]
  if (entry.status === "cancelled")
    return zh ? "请求已取消" : "Request cancelled"
  if (entry.status === "stopped")
    return zh ? "停止记录时仍在等待" : "Still pending when recording stopped"
  if (entry.status === "pending")
    return zh ? "等待响应" : "Waiting for response"
  if (entry.error === "timeout") return zh ? "请求超时" : "Request timed out"
  if (entry.error === "interrupted")
    return zh ? "后台中断，请求结果未知" : "Worker interrupted, outcome unknown"
  if (result.queryStatus === QueryStatus.InvalidSession)
    return zh ? "Apple 密码会话已失效" : "Apple Passwords session expired"
  if (entry.error === "invalidResponse")
    return zh ? "无法读取有效回复" : "Could not read a valid reply"
  if (entry.error === "apple.query")
    return zh ? "Apple 助手返回异常状态" : "Unexpected Apple helper status"
  if (entry.error === "locked") return zh ? "密码库已锁定" : "Vault locked"
  if (entry.error === "network")
    return zh ? "网络连接失败" : "Network connection failed"
  if (entry.error === "disconnected")
    return zh ? "连接已断开" : "Connection lost"
  if (entry.error === "apple.passwordMismatch")
    return zh
      ? "助手回复无法唯一确定登录项"
      : "Helper reply did not identify a unique login"
  if (entry.error === "pageChanged")
    return zh
      ? "目标页面已变化，已中止操作"
      : "Target page changed, stopped the operation"
  if (entry.error === "http")
    return zh ? "服务器返回错误" : "Server returned an error"
  if (entry.error || (entry.status === "error" && !result.failed))
    return zh ? "请求失败" : "Request failed"
  if (knownStep(operation)) return TRACE_STEPS[operation][zh ? "zh" : "en"]
  if (Object.hasOwn(VAULT_STEPS, operation))
    return VAULT_STEPS[operation as VaultStep][zh ? 1 : 0]
  if (
    entry.channel === "page" ||
    operation.startsWith("content.") ||
    operation === "menu.close"
  ) {
    const summary = pageSummary(operation, result, zh)
    if (summary) return summary
  }
  if (operation === "popup.clearSearch")
    return zh ? "清空弹窗搜索" : "Cleared the popup search"
  if (operation === "apple.checkSetup" && result.reached === true)
    return zh ? "已连接 Apple 密码助手" : "Reached the Apple Passwords helper"
  if (operation === "SiteStatus" && typeof result.keepsLogins === "boolean") {
    if (result.keepsLogins)
      return zh ? "助手报告此站点有登录项" : "Helper reports saved logins"
    return zh ? "助手未报告此站点有登录项" : "Helper reported no saved logins"
  }
  if (operation === "GetLoginNamesForUrl" && count(result.entries)) {
    const total = count(result.listed) ? result.listed : result.entries
    const summary = zh
      ? `助手返回 ${total} 条`
      : `Helper returned ${quantity(total, "entry", "entries")}`
    return count(result.logins)
      ? summary +
          (zh
            ? `，解析出 ${result.logins} 个登录项`
            : `, parsed ${quantity(result.logins, "login")}`)
      : summary
  }
  const apple = appleSummary(result, zh)
  if (apple) return apple
  if (operation === "apple.checkSetup" && result.reached === false)
    return zh
      ? "无法连接 Apple 密码助手"
      : "Could not reach the Apple Passwords helper"
  if (operation === "bitwarden.passwordsAvailability") {
    if (result.availability === "ready")
      return zh
        ? "可从 Apple 密码读取账号"
        : "Apple Passwords can list accounts"
    if (result.availability === "locked")
      return zh
        ? "读取账号前需配对 Apple 密码"
        : "Pair Apple Passwords to list accounts"
    if (result.availability === "off")
      return zh
        ? "此服务器无法使用 Apple 密码"
        : "Apple Passwords unavailable for this server"
  }
  if (operation === "popup.loginHint") {
    if (result.responseType === "null")
      return zh ? "此站点没有登录提示" : "No sign-in hint for this site"
    if (result.responseType === "string")
      return zh
        ? "此站点已关闭登录提示"
        : "Sign-in hints disabled for this site"
    if (typeof result.pinned === "boolean")
      return zh ? "此站点已有登录提示" : "Sign-in hint available for this site"
  }
  if (operation === "popup.takeView") {
    if (result.view === "main")
      return zh ? "打开弹窗首页" : "Opened the main popup"
    return zh ? "读取弹窗目标视图" : "Read popup destination"
  }
  if (operation === "popup.syncAll" || operation === "bitwarden.sync")
    return zh ? "同步请求已完成" : "Sync request completed"
  if (operation === "popup.recent" && count(result.entries))
    return zh
      ? `最近填充 ${result.entries} 条`
      : quantity(result.entries, "recent fill")
  if (operation === "popup.httpAuth" && result.responseType === "null")
    return zh ? "没有待处理的 HTTP 登录请求" : "No pending HTTP sign-in"
  if (operation === "popup.codeSetup" || operation === "popup.httpAuth")
    return zh ? "已读取候选密码库" : "Loaded candidate vaults"
  if (operation === "popup.state") {
    if (params?.statusOnly)
      return zh ? "只检查密码库状态" : "Checked vault status only"
    if (result.hasPage === false)
      return zh ? "当前标签页没有可匹配的网页" : "No web page in the active tab"
    if (params?.pageOnly)
      return zh ? "只读取当前页面" : "Read the active page only"
    if (result.paused)
      return zh ? "此站点已暂停填充" : "Filling paused on this site"
  }
  if (operation === "menu.state" && result.pendingAccounts)
    return zh
      ? "菜单已就绪，等待加载账号"
      : "Menu ready, accounts still loading"
  if (operation === "menu.state" && params?.part === "suggestion")
    return zh ? "已读取注册建议" : "Loaded sign-up suggestion"
  if (operation === "bitwarden.accounts")
    return zh ? "已读取 Bitwarden 账号状态" : "Read Bitwarden account status"
  if (operation === "vault.match") {
    const { configured, excluded, locked, vaults, queried, failed } = result
    if (count(failed) && failed > 0)
      return zh
        ? `${failed} 个密码库查询失败`
        : `Lookup failed in ${quantity(failed, "vault")}`
    if (configured === 0)
      return zh
        ? "没有配置密码库，未查询登录项"
        : "No vaults configured, skipped lookup"
    if (count(excluded) && excluded > 0 && excluded === configured)
      return zh
        ? `站点规则排除了全部 ${configured} 个密码库，未查询登录项`
        : `Site rules excluded ${quantity(configured, "vault")}, skipped lookup`
    if (queried === 0) {
      if (locked === 1 && vaults === 1)
        return zh
          ? "唯一的密码库已锁定，未查询登录项"
          : "The only eligible vault is locked, skipped lookup"
      if (count(locked) && locked > 0 && locked === vaults)
        return zh
          ? `${locked} 个密码库全部锁定，未查询登录项`
          : `All ${quantity(locked, "eligible vault")} locked, skipped lookup`
      return zh
        ? "没有就绪的密码库，未查询登录项"
        : "No vault ready, skipped lookup"
    }
    if (count(queried)) {
      const lookup = zh
        ? `查询了 ${queried} 个密码库`
        : `Queried ${quantity(queried, "vault")}`
      return count(result.matches)
        ? `${lookup}${zh ? "，" : ", found "}${matches(result.matches, zh)}`
        : lookup
    }
  }
  if (operation === "vault.lookup" || operation === "vault.search") {
    const summary = lookupSummary(result, zh)
    if (summary) return summary
  }
  if (entry.status === "event" && entry.channel === "apple")
    return zh ? "收到助手通知" : "Received helper notification"
  if (result.failed) return zh ? "密码库读取失败" : "Vault read failed"
  if (result.hasError)
    return zh ? "响应中包含错误" : "Response contained an error"
  if (count(result.matches)) {
    if (result.ready === 0 && result.vaults && result.locked === result.vaults)
      return zh ? "所有密码库均已锁定" : "All vaults locked"
    return matches(result.matches, zh)
  }
  if (count(result.items))
    return zh
      ? `返回 ${result.items} 条`
      : `Returned ${quantity(result.items, "item")}`
  if (entry.status === "event") return zh ? "收到事件" : "Event received"
  if (entry.channel === "http")
    return zh ? "HTTP 请求已完成" : "HTTP request completed"
  return zh ? "请求已完成" : "Request completed"
}

function inline(value: string) {
  // One line per record even for pasted queries or unusual vault labels.
  return value
    .replaceAll("\r", "\\r")
    .replaceAll("\n", "\\n")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
}

// Summary text covers these values. Retain the exact field names in search and full mode.
const summarized = new Set([
  "fieldCount",
  "responseType",
  "isTopFrame",
  "target",
  "pageOnly",
  "statusOnly",
  "paused",
  "hasPage",
  "matchAttempted",
  "configured",
  "queried",
  "cacheHit",
  "codeLookupFailed",
  "duplicates",
  "listed",
  "invalidEntries",
  "neverSavedEntries",
  "siteFiltered",
  "portCollisions",
  "portMismatches",
  "secondaryHostMatches",
  "unreadable",
  "cachedUnreadable",
  "siteQuery",
  "availability",
  "pendingAccounts",
  "passkeyOutcome",
  "dismissed",
  "items",
])
const pageAnswers = new Set([
  "content.hasCodes",
  "content.codeCandidate",
  "fillsPassword",
  "fill",
  "fillNew",
  "fillField",
])
const pageSettings = new Set([
  "active",
  "menuTrigger",
  "hasField",
  "asksForPassword",
  "fillsPassword",
])

function compactField(
  entry: LogEntry,
  key: string,
  value: string | number | boolean,
) {
  const { operation, result } = entry
  if (
    summarized.has(key) ||
    value === "[REDACTED]" ||
    value === "[USERNAME]" ||
    value === "[PASSWORD]"
  )
    return false
  if (operation === "apple.merge") return false
  if (operation === "GetLoginNamesForUrl" && key === "logins") return false
  if (key === "fillOutcome") return false
  if (key === "hasMenuToken") return operation !== "content.openMenu"
  if (key === "noAddresses" || key === "disabledLogins") return false
  if (
    key === "candidates" &&
    (typeof result?.cacheHit === "boolean" || result?.listed === value)
  )
    return false
  if (key === "differentSiteDuplicates" && value === result?.portCollisions)
    return false
  if (key === "booleanResult") return !pageAnswers.has(operation)
  if (key === "hasError" && result?.passkeyOutcome === "error") return false
  if (key === "matches") return !!result?.failed || !!result?.paused
  if (key === "hasQuery" && entry.params?.query !== undefined) return false
  if (
    key === "entries" &&
    (operation === "popup.recent" || operation === "GetLoginNamesForUrl")
  )
    return false
  if (key === "view" && value === "main") return false
  if (key === "phase" || key === "problem") return !result?.[key]
  if (key === "ready" || key === "vaults")
    return (
      operation === "bitwarden.accounts" ||
      !!entry.params?.statusOnly ||
      operation === "popup.httpAuth" ||
      operation === "popup.codeSetup"
    )
  if (
    key === "locked" &&
    result?.locked === result?.vaults &&
    operation === "vault.match"
  )
    return false
  if (key === "excluded" && result?.excluded === result?.configured)
    return false
  if (key === "failed" && operation === "vault.match") return false
  if (
    pageSettings.has(key) &&
    (operation === "content.init" || operation === "fieldInfo")
  )
    return false
  if (key === "https" || key === "siteEnabled") return value === false
  if (
    key === "defaultMatch" ||
    key === "queryStatus" ||
    key === "candidates" ||
    key === "enabled"
  )
    return true
  return Boolean(value)
}

function fields(entry: LogEntry, values: LogEntry["params"], verbose: boolean) {
  if (!values) return ""
  return Object.entries(values)
    .filter(
      ([key, value]) =>
        value !== undefined && (verbose || compactField(entry, key, value)),
    )
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(" ")
}

function frameLabel(params: LogEntry["params"], language: Language) {
  const zh = language === "zh-CN"
  if (params?.isTopFrame === true) return zh ? "主框架" : "Top frame"
  if (params?.isTopFrame === false) return zh ? "嵌入框架" : "Subframe"
  if (params?.target === "allFrames") return zh ? "所有框架" : "All frames"
  if (params?.target === "document") return zh ? "指定文档" : "Target document"
  return ""
}

export function activityTime(time: number) {
  const date = new Date(time)
  return (
    date.toTimeString().slice(0, 8) +
    "." +
    String(date.getMilliseconds()).padStart(3, "0")
  )
}

export function activityMessage(
  entry: LogEntry,
  language: Language,
  verbose = true,
) {
  const message = activitySummary(entry, language)
  const request = fields(
    entry,
    entry.params,
    verbose || knownMessage(entry.operation),
  )
  const result = fields(entry, entry.result, verbose)
  const labels = entry.matchedLogins
    ?.map(({ username }) => JSON.stringify(username))
    .join(", ")
  return inline(
    [
      (verbose ||
        !(entry.params?.url || entry.params?.origin || entry.result?.url)) &&
        entry.host,
      !verbose && frameLabel(entry.params, language),
      message,
      entry.error && `error=${entry.error}`,
      entry.cmd !== undefined && `cmd=${entry.cmd}`,
      entry.replyCmd !== undefined && `replyCmd=${entry.replyCmd}`,
      request,
      result && request && "→",
      result,
      labels && `users=[${labels}]`,
      entry.httpStatus &&
        `${entry.httpStatus} · ${entry.status === "ok" && entry.httpStatus < 400 ? "OK" : "Error"}`,
      entry.parentId && `parent=#${entry.parentId}`,
    ]
      .filter(Boolean)
      .join("  "),
  )
}

/** Same text for selection, search, and the scrubbed plain-text copy. */
export function activityLine(entry: LogEntry, language: Language) {
  return [
    activityTime(entry.startedAt),
    logLevel(entry),
    `[${entry.source}/${entry.channel === "http" ? "HTTP" : entry.channel}]`,
    entry.method,
    entry.operation,
    `#${entry.id} ·`,
    activityMessage(entry, language),
    entry.durationMs !== undefined && `${entry.durationMs} ms`,
  ]
    .filter(Boolean)
    .join(" ")
}
