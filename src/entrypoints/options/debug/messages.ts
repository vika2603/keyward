import { currentLanguage, localizedLabels } from "@/lib/i18n"
import { Cmd } from "@/lib/providers/apple/protocol"

// Loaded with the development page only.
export const labels = localizedLabels({
  preview: ["Preview", "预览"],
  invalidPreview: [
    "Complete the parameters to preview this request.",
    "参数填写完整后会显示请求预览。",
  ],
  previewTitle: ["Request preview", "请求预览"],
  beforeEncryption: ["Before encryption", "加密前"],
  plaintext: ["Plaintext", "明文"],
  encrypted: ["Encrypted", "加密"],
  delivery: ["Message to Helper", "发给 Helper 的消息"],
  deliveryHelp: [
    "The local Helper receives QID and the encrypted body (SMSG). A top-level url, when present, is sent in plaintext.",
    "本机 Helper 收到 QID 和加密请求体（SMSG）。如果带有外层 url，该字段以明文发送。",
  ],
  timeoutLabel: ["Timeout", "超时"],
  replyLabel: ["Reply", "响应命令"],
  compare: ["Compare with", "对比"],
  unchanged: ["Unchanged", "未变化"],
  noResponseComparison: [
    "Two replies are needed to compare response fields.",
    "两次请求都收到响应后才能对比响应字段。",
  ],
  bothCancelled: ["Both requests were cancelled.", "两次请求均已取消。"],
  changed: ["Changed", "修改"],
  added: ["Added", "新增"],
  removed: ["Removed", "移除"],
  restore: ["Restore", "恢复"],
  manualUrl: ["Enter manually", "手动指定"],
  omitUrl: ["Omit", "不发送"],
  useBodyUrl: ["Follow body.URL", "跟随 body.URL"],
  urlMode: ["Top-level url mode", "外层 url 发送方式"],
  noUrl: ["Omitted", "不发送"],
  request: ["Request", "请求"],
  response: ["Response", "响应"],
  strongPasswordFlag: ["Automatic strong passwords flag", "自动强密码标记"],
  history: ["Request log", "请求日志"],
  viewLog: ["View log", "查看日志"],
  noResults: ["No matches", "无匹配项"],
  invalidSession: ["Session expired", "会话已失效"],
  transport: ["Transport", "传输方式"],
  rawQuery: ["Query", "加密查询"],
  rawPlain: ["Plain", "明文请求"],
  rawPost: ["Post", "单向消息"],
  method: ["Method", "方法"],
  command: ["Command", "命令号"],
  outerUrl: ["Top-level url", "Helper 消息 url"],
  custom: ["Custom command", "自定义命令"],
  message: ["Message fields", "消息字段"],
  bodyMode: ["Body format", "请求体格式"],
  form: ["Form", "表单"],
  json: ["JSON", "JSON"],
  fieldName: ["Field name", "字段名"],
  fieldType: ["Type", "类型"],
  fieldValue: ["Value", "值"],
  typeString: ["String", "字符串"],
  typeNumber: ["Number", "数字"],
  typeBoolean: ["Boolean", "布尔值"],
  typeNull: ["Null", "空值"],
  typeJson: ["JSON", "JSON"],
  addField: ["Add field", "添加字段"],
  removeField: ["Remove field", "删除字段"],
  noFields: [
    "No fields. Send as is or add a field.",
    "当前消息没有字段，可直接发送或添加字段。",
  ],
  emptyKey: ["Enter a field name.", "请输入字段名。"],
  duplicateKey: ["Field names must be unique.", "字段名不能重复。"],
  invalidNumber: ["Enter a valid number.", "请输入有效数字。"],
  invalidValue: ["Enter true or false.", "请填写 true 或 false。"],
  body: ["Request body", "请求体"],
  format: ["Format", "格式化"],
  reset: ["Reset template", "重置模板"],
  advanced: ["Advanced", "高级选项"],
  advancedChanged: ["Using custom request parameters", "已使用自定义请求参数"],
  timeout: ["Timeout (ms)", "超时（毫秒）"],
  reply: ["Reply command", "响应命令号"],
  optional: ["Optional", "可选"],
  run: ["Send", "发送"],
  cancel: ["Cancel request", "取消请求"],
  cancelling: ["Cancelling…", "正在取消…"],
  cancelFailed: [
    "The request is no longer waiting for a reply.",
    "该请求已结束等待。",
  ],
  pairFirst: ["Pair to send encrypted queries.", "加密查询需要先配对。"],
  postHint: ["Sends once without waiting for a reply.", "发送后不等待响应。"],
  checking: ["Checking connection…", "正在检查连接…"],
  disabled: [
    "Passwords is turned off. Enable it in Vaults.",
    "Passwords 已关闭，请在密码库中启用。",
  ],
  unavailable: ["Helper unavailable", "无法连接到 Helper"],
  notReady: [
    "Check the connection above before sending.",
    "请先检查上方的连接状态。",
  ],
  connecting: ["Connecting…", "正在连接…"],
  awaitingCode: ["Waiting for pairing code", "等待配对码"],
  paired: ["Paired · ready", "已配对 · 可用"],
  state: ["Session state", "会话状态"],
  refresh: ["Refresh status", "刷新状态"],
  notifications: ["Helper notifications", "助手通知"],
  clearNotifications: ["Clear notifications", "清空通知"],
  noNotifications: ["No notifications yet", "暂无通知"],
  notificationsDisconnected: ["Notifications disconnected", "通知连接已断开"],
  reconnect: ["Reconnect", "重新连接"],
  passwordsDisabled: ["PasswordsDisabled", "密码功能已停用"],
  reloginNeeded: ["ReloginNeeded", "需要重新登录"],
  oneTimeCodeAvailable: ["OneTimeCodeAvailable", "有可用的验证码"],
  startPairing: ["Start pairing", "开始配对"],
  submitCode: ["Pair", "配对"],
  cancelPairing: ["Cancel pairing", "取消配对"],
  pin: ["Pairing code", "配对码"],
  lock: ["Lock", "锁定"],
  invalidCommand: [
    "Use a non-negative integer for the command.",
    "命令号必须是非负整数。",
  ],
  invalidReply: [
    "Use a non-negative integer for the reply command.",
    "响应命令号必须是非负整数。",
  ],
  invalidTimeout: [
    "Timeout must be between 1 and 2147483647 ms.",
    "超时范围为 1 到 2147483647 毫秒。",
  ],
  invalidQid: ["Enter a QID.", "请输入 QID。"],
  invalidJson: ["Check the JSON syntax.", "请检查 JSON 语法。"],
  objectRequired: ["Enter a JSON object.", "JSON 顶层必须是对象。"],
  reserved: [
    "Set cmd in the command field. The session assigns tabId and frameId.",
    "请在命令号栏填写 cmd。会话会自动分配 tabId 和 frameId。",
  ],
  running: ["Sending…", "发送中…"],
  runningHint: ["Waiting for the helper to reply…", "正在等待响应…"],
  success: ["Received", "已收到"],
  sent: ["Sent", "已发送"],
  error: ["Failed", "失败"],
  cancelled: ["Cancelled", "已取消"],
  commandHelp: [
    "The numeric command sent to the helper. Selecting a method fills in its defaults.",
    "发送给助手的数字命令号。选择方法会填入该方法的默认参数。",
  ],
  qidHelp: [
    "The query identifier sent alongside the encrypted body. The template supplies the method name.",
    "与加密请求体一起发送的查询标识。模板默认填入所选方法的名称。",
  ],
  urlHelp: [
    "The local Helper receives this field in plaintext. Follow uses the current body.URL. A missing or empty value is omitted.",
    "外层 url 以明文发给本机 Helper。跟随时使用当前 body.URL，字段缺失或为空时不发送。",
  ],
  bodyHelp: [
    "The body is encrypted into SMSG. Commands 4 and 5 also send body.URL in plaintext by default. Change this in Advanced.",
    "请求体加密成 SMSG。4、5 号命令默认还会把 body.URL 作为明文 url 发送，可在高级选项中更改。",
  ],
  replyHelp: [
    "Only replies to this request are matched. Leave blank to use the request command. For example, saving a login sends command 6 and waits for command 4.",
    "只匹配本次请求的响应。留空时使用请求的命令号。例如，保存登录信息时发送命令 6，等待命令 4 的响应。",
  ],
  timeoutHelp: [
    "How long to wait for a reply, in milliseconds. 15,000 ms is 15 seconds.",
    "等待响应的最长时间，单位为毫秒。15000 毫秒等于 15 秒。",
  ],
  customHelp: [
    "Custom field. Its name, type and value come from this row.",
    "自定义字段，按这一行填写的名称、类型和值发送。",
  ],
  sensitive: [
    "Requests and replies may contain sensitive data. Check before copying.",
    "请求和响应可能包含敏感信息，复制前请确认。",
  ],
  copy: ["Copy request and result", "复制请求和结果"],
  copied: ["Copied", "已复制"],
  clear: ["Clear", "清空"],
  cancelledHint: [
    "Stopped waiting. An operation already sent may still complete.",
    "已停止等待。已发出的操作仍可能执行。",
  ],
})

// Describe the template defaults without imposing a schema on custom messages.
const fieldHints: Record<string, [string, string]> = {
  ACT: [
    "Action number. Templates use 5 for listing, 2 for a lookup and 4 for saving.",
    "操作编号。模板用 5 列出条目，2 查询单条，4 保存。",
  ],
  URL: [
    "Enter a host name for commands 4 and 5. By default it is also sent as the plaintext top-level url. Change this in Advanced.",
    "4、5 号命令通常填主机名，默认会同步到外层明文 url，可在高级选项中更改。",
  ],
  USR: [
    "Username on the existing login. This is a string, even for numeric usernames.",
    "当前登录条目的用户名。即使是纯数字账号，通常也用字符串。",
  ],
  PWD: [
    "Existing password. The save template leaves it empty.",
    "原密码。保存模板默认留空。",
  ],
  NURL: ["Site to save with the login.", "要保存的新站点。"],
  NUSR: ["Username to save.", "要保存的新用户名。"],
  NPWD: [
    "Password to save. It can appear in the request log.",
    "要保存的新密码。该值会出现在请求日志中。",
  ],
  TYPE: [
    "The entry category. The verification code template uses oneTimeCodes.",
    "条目类别。验证码模板使用 oneTimeCodes。",
  ],
  frameURLs: [
    "Start with the full URL of the frame containing the code field, then its parent frames from inner to outer. Command 16 lists accounts using these URLs. The top-level url can be blank.",
    "数组第一项填验证码输入框所在页面的完整网址，再由内向外填写各层父框架的网址。16 号命令用这些网址查询账号，外层 url 可留空。",
  ],
  username: [
    "For command 17, use the username from the selected entry in the command 16 response. Leave blank for an unnamed account.",
    "17 号命令读取验证码时，填写 16 号命令返回的对应条目中的 username。没有用户名的账号可留空。",
  ],
  searchQueryURL: [
    "Optional URL to search for in Passwords. Use a full URL such as https://example.test.",
    "可选的搜索网址。建议填写完整网址，如 https://example.test。搜索结果显示在 Passwords 中。",
  ],
  newPasswordWithSuggestedURL: [
    "Suggested URL for the new password sheet, if supported by the app.",
    "打开新建密码表单时建议填写的网址，需要 App 支持。",
  ],
  payload: [
    "The site status template uses a JSON string containing TID and URL.",
    "网站状态模板使用包含 TID 和 URL 的 JSON 字符串。",
  ],
}

export function fieldHint(key: string) {
  const hint = Object.hasOwn(fieldHints, key) && fieldHints[key]
  if (!hint) return labels().customHelp
  return hint[currentLanguage() === "zh-CN" ? 1 : 0]
}

const purposes: Record<number, [string, string]> = {
  [Cmd.SiteStatus]: ["Site status", "检查站点状态"],
  [Cmd.GetLoginNamesForUrl]: ["List logins", "查询登录列表"],
  [Cmd.GetPasswordForLoginName]: ["Read password", "读取密码"],
  [Cmd.SetPasswordForLoginNameAndUrl]: ["Save login", "保存登录信息"],
  [Cmd.GetOneTimeCodes]: ["List verification codes", "查询验证码列表"],
  [Cmd.DidFillOneTimeCode]: ["Read verification code", "读取验证码"],
  [Cmd.Hello]: ["Helper capabilities", "查看助手能力"],
  [Cmd.LaunchPasswordsApp]: ["Open Passwords", "打开密码 App"],
}

export function methodPurpose(cmd: number) {
  return purposes[cmd]?.[currentLanguage() === "zh-CN" ? 1 : 0]
}
