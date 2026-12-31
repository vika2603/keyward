export const common = {
  "common.lastUsed": ["Last used", "上次使用"],
  "common.applePasswords": ["Passwords", "Passwords"],
  "common.bitwarden": ["Bitwarden", "Bitwarden"],
  "common.noUsername": ["(no username)", "（无用户名）"],
  "common.loading": ["Loading…", "正在加载…"],
  "common.retry": ["Try again", "重试"],
  "common.noSaveTarget": ["Nowhere to save", "没有可保存的位置"],
  "vault.failed": ["Couldn't load", "读取失败"],
  "vault.unavailable": ["Unavailable", "不可用"],
  "vault.setUpDetail": ["Run one command in Terminal", "在终端运行一条命令"],
  "error.forbidden": ["This action is not allowed.", "不允许执行这个操作。"],
  "error.locked": ["The vault is locked.", "密码库已锁定。"],
  "error.alias.auth": [
    "Check your API key and its permissions in Email aliases.",
    "请在「邮箱别名」中检查 API 密钥和权限。",
  ],
  "error.alias.rate": [
    "Too many alias requests. Try again later.",
    "创建别名过于频繁，请稍后再试。",
  ],
  "error.alias.timeout": [
    "Request timed out. Check the service before creating another alias.",
    "请求超时，请先到服务商处确认别名是否已创建。",
  ],
  "error.alias.response": [
    "The service did not return a valid email address.",
    "服务商没有返回有效的邮箱地址。",
  ],
  "error.network": ["Can't reach the server.", "无法连接服务器。"],
  "error.interrupted": ["The action was interrupted.", "操作已中断。"],
  "error.invalidInput": ["The input is not valid.", "输入的内容无效。"],
  "error.invalidSite": ["Enter a valid web address.", "请输入有效的网址。"],
  "error.notFound": ["Can't find this item.", "找不到这个条目。"],
  "error.unknownVault": [
    "This vault is not available right now.",
    "这个密码库当前不可用。",
  ],
  "error.notWebPage": ["This page is not a web page.", "当前页面不是网页。"],
  "error.fillDisabled": [
    "Filling is not allowed on this page.",
    "这个页面不允许填充。",
  ],
  "error.linkIneffective": [
    "This login can't be used on this site.",
    "这条登录无法用于当前网站。",
  ],
  "error.insecureHttp": [
    "This page uses unencrypted HTTP, while this login is saved for HTTPS.",
    "当前页面使用未加密的 HTTP，而这条登录保存的是 HTTPS 地址。",
  ],
  "error.pageChanged": [
    "The page changed, so nothing was filled.",
    "页面已经变化，没有填入。",
  ],
  "error.clipboard": ["Couldn't copy to the clipboard.", "无法复制到剪贴板。"],
  "error.unsupported": ["This isn't available yet", "这项功能暂时不能用"],
  "error.unsupported.detail": [
    "This works once the browser restarts.",
    "重启浏览器后可用。",
  ],
  "common.close": ["Close", "关闭"],
  "common.undo": ["Undo", "撤销"],
  "error.noCode": [
    "This login has no verification code.",
    "这条登录没有验证码。",
  ],
  "error.noPassword": [
    "This login has no saved password.",
    "这条登录没有保存密码。",
  ],
  "error.invalidCodeKey": [
    "The saved authenticator key can't be read.",
    "无法读取保存的验证器密钥。",
  ],
  "error.noSetup": [
    "There's no verification code to set up.",
    "没有待设置的验证码。",
  ],
  "error.ambiguousLogin": [
    "Several logins match. Choose the login in your vault to update it.",
    "有多条匹配的登录，请在密码库中选择要更新的记录。",
  ],
  "error.notEditable": [
    "This login can't be changed here.",
    "这条登录不能在这里修改。",
  ],
  "error.apple.unavailable": [
    "Can't connect to Passwords.",
    "无法连接 Passwords。",
  ],
  "error.apple.disabled": [
    "Passwords is turned off in settings.",
    "Passwords 已在设置中关闭。",
  ],
  "error.apple.wrongCode": ["The code is not correct.", "验证码不正确。"],
  "error.apple.refused": ["The Mac refused to pair.", "Mac 拒绝了这次配对。"],
  "error.apple.protocol": ["Pairing failed.", "配对失败。"],
  "error.apple.unsupported": [
    "This Mac's password helper version is not supported.",
    "这台 Mac 的密码组件版本不受支持。",
  ],
  "error.apple.noPairing": ["The pairing has expired.", "配对已失效。"],
  "error.apple.notSaved": [
    "Passwords didn't save this login.",
    "Passwords 没有保存这条登录。",
  ],
  "error.apple.usernameUnchanged": [
    "Passwords didn't change the username.",
    "Passwords 没有更改用户名。",
  ],
  "error.apple.saveUnconfirmed": [
    "Can't tell whether Passwords saved this login.",
    "无法确认 Passwords 是否保存了这条登录。",
  ],
  "error.apple.emptyUsername": [
    "Passwords needs a username.",
    "Passwords 需要填写用户名。",
  ],
  "error.apple.emptyPassword": [
    "Passwords needs a password.",
    "Passwords 需要填写密码。",
  ],
  "error.apple.unsupportedSite": [
    "Passwords can't save logins for this address.",
    "Passwords 不能保存这个地址的登录。",
  ],
  "error.apple.passwordMismatch": [
    "Couldn't match the password to this login. Check it in the Passwords app.",
    "无法确认密码属于这条登录，请在「密码」App 中核对。",
  ],
  "error.apple.ambiguousCode": [
    "Passwords has several verification codes for this username on this site.",
    "Passwords 里这个网站的同一用户名有多条验证码。",
  ],
  "error.apple.query": [
    "The Passwords request failed.",
    "Passwords 请求失败。",
  ],
  "error.bitwarden.wrongPassword": [
    "The master password is not correct.",
    "主密码不正确。",
  ],
  "error.bitwarden.auth": [
    "The email, master password or code is not correct.",
    "邮箱、主密码或验证码不正确。",
  ],
  "error.bitwarden.signedOut": [
    "The server signed this account out.",
    "服务器已让这个账号退出登录。",
  ],
  "error.bitwarden.noPendingSignIn": [
    "The sign-in has expired.",
    "登录已过期。",
  ],
  "error.bitwarden.method": [
    "This verification method is not supported.",
    "不支持这种验证方式。",
  ],
  "error.bitwarden.reprompt": [
    "This item asks for the master password again.",
    "这个条目需要再次输入主密码。",
  ],
  "error.bitwarden.noData": [
    "Nothing has been synced yet.",
    "还没有同步到数据。",
  ],
  "error.bitwarden.passkeyRejected": [
    "The server did not accept the passkey.",
    "服务器没有接受这个通行密钥。",
  ],
  "error.bitwarden.securityKeyRejected": [
    "The server did not accept the passkey or security key.",
    "服务器没有接受这个通行密钥或安全密钥。",
  ],
  "error.bitwarden.passkeyNoEncryption": [
    "This passkey can't unlock the vault.",
    "这个通行密钥不能解锁密码库。",
  ],
  "error.bitwarden.noMasterPassword": [
    "This account has no master password.",
    "这个账号没有主密码。",
  ],
  "error.bitwarden.signInFailed": [
    "The sign-in didn't finish.",
    "登录没有完成。",
  ],
  "error.bitwarden.api": [
    "The server returned an error: {message}",
    "服务器返回错误：{message}",
  ],
  "error.bitwarden.apiWithoutMessage": [
    "The server returned an error.",
    "服务器返回错误。",
  ],
  "error.internal": ["Something went wrong.", "出错了。"],
  "pairing.wrongCodeRestarted": [
    "The code is not correct; the Mac shows a new one.",
    "验证码不正确，Mac 上已显示新的验证码。",
  ],
  "pairing.enterCode": [
    "Enter the six-digit code shown on the Mac.",
    "输入 Mac 上显示的六位验证码。",
  ],
  "pairing.title": ["Pair with this Mac", "与这台 Mac 配对"],
  "pairing.newCode": ["Get a new code", "重新获取验证码"],
  "pairing.codeLabel": ["Six-digit code", "六位验证码"],
  "pairing.connecting": ["Connecting to Passwords…", "正在连接 Passwords…"],
  "pairing.paired": ["Paired.", "已配对。"],
  "pairing.setUp.title": ["Set up Passwords", "设置 Passwords"],
  "unlock.noAccount": [
    "No Bitwarden account is signed in yet.",
    "还没有登录 Bitwarden 账号。",
  ],
  "unlock.signIn": ["Sign in", "登录"],
  "unlock.title": ["Unlock Bitwarden", "解锁 Bitwarden"],
  "unlock.server": ["Server: {host}", "服务器：{host}"],
  "unlock.accountLabel": ["Account to unlock", "要解锁的账号"],
  "unlock.masterPassword": ["Master password", "主密码"],
  "unlock.enterPassword": ["Enter the master password.", "请输入主密码。"],
  "unlock.unlock": ["Unlock", "解锁"],
  "unlock.busy": ["Unlocking…", "正在解锁…"],
  "unlock.passkey": ["Unlock with a passkey", "使用通行密钥解锁"],
  "unlock.fromVault": ["Unlock with {vault}", "使用 {vault} 解锁"],
  "unlock.notKept": [
    "{vault} keeps no login for this account.",
    "{vault} 里没有这个账号的登录。",
  ],
  "unlock.alreadyUnlocked": ["This account is unlocked.", "这个账号已解锁。"],
} as const satisfies Record<string, readonly [english: string, chinese: string]>
