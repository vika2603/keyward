import { MAX_ENTRIES } from "@/lib/diagnostics"
import { currentLanguage, localizedLabels } from "@/lib/i18n"

export const activityLabels = localizedLabels({
  start: ["Start recording", "开始记录"],
  stop: ["Stop recording", "停止记录"],
  download: ["Download log", "下载日志"],
  downloadJson: ["Download JSON", "下载 JSON"],
  disconnected: ["Log disconnected", "日志连接已断开"],
  reconnect: ["Reconnect", "重新连接"],
  title: ["Activity log", "活动日志"],
  privacyTitle: ["Log privacy", "日志隐私"],
  privacy: [
    "Copies and downloads hide sites, usernames and searches. Passwords, codes and tokens stay masked.",
    "本次会话可见站点、用户名和搜索词，复制和下载时自动脱敏。密码、验证码和令牌始终隐藏。",
  ],
  empty: ["No activity recorded", "还没有日志"],
  waiting: ["Waiting for activity", "等待插件活动"],
  search: ["Filter activity", "筛选日志"],
  placeholder: [
    "Search methods, sites, fields or values",
    "搜索方法、域名、字段名或值",
  ],
  channel: ["Channel", "通道"],
  all: ["All channels", "全部通道"],
  failures: ["Errors", "错误"],
  noMatches: ["No matching entries", "没有符合条件的记录"],
  reset: ["Reset filters", "重置筛选"],
  replaced: ["older entries removed", "条较早记录已移除"],
  clear: ["Clear log", "清空日志"],
  copy: ["Copy report", "复制报告"],
  copyText: ["Copy log", "复制日志"],
  follow: ["Follow latest", "回到最新"],
  warnings: ["Warnings", "警告"],
  copied: ["Copied with private fields removed", "已脱敏并复制"],
  verbose: ["All fields", "全部字段"],
  preview: ["Preview report", "预览报告"],
  report: ["Issue report", "问题报告"],
  review: [
    "Includes the filtered entries with site names replaced. Review before you share it. Nothing is uploaded.",
    "仅包含筛选后的记录，域名已替换为编号。请在分享前检查内容，报告不会自动上传。",
  ],
  details: ["Details", "详情"],
  context: ["Context", "上下文"],
  input: ["Input", "输入"],
  outcome: ["Outcome", "处理结果"],
  steps: ["Steps", "关联步骤"],
  frame: ["Frame", "框架"],
  topFrame: ["Top frame", "主框架"],
  subframe: ["Subframe", "嵌入框架"],
  menuToken: ["Menu token", "菜单令牌"],
  present: ["Present", "有"],
  absent: ["Absent", "无"],
  fields: ["Fields", "字段"],
  viewJson: ["View JSON", "查看 JSON"],
  collapse: ["Collapse entry", "收起详情"],
  related: ["Related requests", "相关请求"],
  pending: ["Pending", "等待中"],
  ok: ["OK", "成功"],
  error: ["Error", "失败"],
  cancelled: ["Cancelled", "已取消"],
  event: ["Event", "通知"],
  stopped: ["Recording stopped", "已停止记录"],
  runtime: ["Extension", "插件消息"],
  match: ["Site matching", "站点匹配"],
  page: ["Page", "页面通信"],
  apple: ["Apple Helper", "Apple 助手"],
  http: ["HTTP", "HTTP"],
  clipboard: ["Clipboard", "剪贴板"],
  worker: ["Worker", "后台"],
  settings: ["Log settings", "日志设置"],
  preferencesError: [
    "Couldn’t save or load log settings. Check them after restarting.",
    "无法读写日志设置，请在重启后检查设置。",
  ],
  retention: [
    "Log entries expire when the browser session ends.",
    "日志只保留到本次浏览器会话结束。",
  ],
  limit: ["Size limit", "容量上限"],
  usage: ["Current usage", "当前占用"],
  defaultLimit: ["default", "默认"],
  retained: [
    (count: string) => `${count} entries`,
    (count: string) => `已保留 ${count} 条`,
  ],
  estimate: [
    (count: string) => `About ${count} entries at the current average size.`,
    (count: string) => `按当前平均大小，预计可保留约 ${count} 条。`,
  ],
  count: [
    `The oldest entries are removed at the size limit or ${MAX_ENTRIES.toLocaleString("en")} entries, whichever comes first.`,
    `达到容量上限或 ${MAX_ENTRIES.toLocaleString("zh-CN")} 条时，自动移除最早的记录。`,
  ],
  trim: [
    "Applying this limit will permanently remove the oldest entries.",
    "应用后将立即移除超出容量的最早记录，无法恢复。",
  ],
  apply: ["Apply", "应用"],
  cancel: ["Cancel", "取消"],
  previous: ["Previous page", "上一页"],
  next: ["Next page", "下一页"],
  copyRow: ["Copy entry", "复制本条"],
  memoryOnly: [
    "Session storage unavailable. These logs may be lost when the worker restarts.",
    "会话存储不可用，后台重启时可能丢失日志。",
  ],
  back: ["Back to results", "返回筛选结果"],
  pause: ["Pause scrolling", "暂停滚动"],
  resume: ["Resume following", "继续跟随"],
  pauseHint: [
    "Keep this view fixed while recording continues",
    "固定当前日志，后台继续记录",
  ],
  newRows: [
    (count: number) => `${count} new`,
    (count: number) => `新增 ${count} 条`,
  ],
  changes: [
    (count: number) => `${count} updated`,
    (count: number) => `${count} 条已更新`,
  ],
  newestFirst: ["Newest first", "最新在上"],
  newestLast: ["Newest last", "最新在下"],
  clearSearch: ["Clear search", "清除搜索"],
  searchHelp: [
    "Combine terms with spaces or quote a phrase. Try #42 http:5xx >250ms, op:vault.sync, source:bitwarden, method:GET, status:pending or level:WARN. Use trace:<id> or span:<id> with IDs from JSON. Press / to search and Esc to clear.",
    "用空格组合条件，双引号匹配短语。用 #42 http:5xx >250ms 查请求链中耗时超过 250 毫秒的 5xx 响应。也可用 op:vault.sync、source:bitwarden、method:GET、status:pending 或 level:WARN。可用 JSON 中的 ID 搜索 trace:<id> 或 span:<id>。按 / 搜索，Esc 清除。",
  ],
  compare: ["Compare with", "对比上次"],
  noChanges: ["No changes in parameters or result", "参数和结果没有变化"],
  previousCall: ["Previous call", "上一次"],
  currentCall: ["This call", "本次"],
})

const explanations: Record<string, [string, string]> = {
  checks: [
    "Saved addresses checked with this rule. A login stops at its first match. Matches count readable logins.",
    "按此规则检查的地址数。每个登录项在首次命中后停止检查，匹配数只统计可读取的登录项。",
  ],
  portCollisions: [
    "These entries had the same username and primary host. Only the saved port differed. The list kept the first entry.",
    "用户名和主站点相同，保存的地址仅端口不同。列表合并了这些条目，保留第一条。",
  ],
  portMismatches: [
    "The Host rule found the same hostname on another port. None of this login’s other saved addresses matched.",
    "主机名相同，但端口不同，未通过主机匹配规则。此登录项的其他地址也没有匹配。",
  ],
  invalidEntries: [
    "The helper returned an invalid record or a record without a string username. An empty string is a valid username.",
    "助手返回了无效记录，或用户名不是字符串。空字符串属于合法用户名。",
  ],
  siteFiltered: [
    "These entries were returned for an equivalent site but none of their saved addresses belonged to it.",
    "等效域名查询返回了这些条目，但它们的已保存地址均不属于被查询的站点。",
  ],
  cachedUnreadable: [
    "Some saved logins could not be read when building the cache. The candidate count excludes them.",
    "建立缓存时有登录项读取失败。候选数量不包含这些条目。",
  ],
  unreadable: [
    "The vault could not read these logins or their saved addresses. They were skipped.",
    "密码库读取登录项或保存的地址失败，已跳过这些条目。",
  ],
  codeLookupFailed: [
    "The code lookup failed independently. Login results were kept, but their code indicators may be missing.",
    "验证码查询单独失败，登录项仍会显示，但可能缺少验证码标记。",
  ],
  sharedRequests: [
    "This lookup reused a request already in progress. The helper call appears under the original request.",
    "复用了进行中的查询，助手调用记录在最初发起查询的请求下。",
  ],
}

export function activityFieldHelp(key: string) {
  return explanations[key]?.[currentLanguage() === "zh-CN" ? 1 : 0]
}
