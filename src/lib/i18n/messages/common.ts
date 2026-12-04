export const en = {
  "common.applePasswords": "Passwords",
  "common.bitwarden": "Bitwarden",
  "common.noUsername": "(no username)",
  "common.loading": "Loading…",
  "common.noSaveTarget": "Nowhere to save",
  "vault.failed": "Couldn't load",
  "vault.unavailable": "Unavailable",
  "vault.setUpDetail": "Run one command in Terminal",

  "error.forbidden": "This action is not allowed.",
  "error.locked": "Pair or unlock first.",
  "error.network": "Can't reach the server.",
  "error.invalidInput": "The input is not valid.",
  "error.invalidSite": "Enter a valid web address.",
  "error.notFound": "Can't find this login.",
  "error.unknownVault": "This vault is not available right now.",
  "error.notWebPage": "This page is not a web page.",
  "error.fillDisabled": "Filling is not allowed on this page.",
  "error.linkIneffective": "This login can't be used on this site.",
  "error.insecureHttp":
    "This page uses unencrypted HTTP, while this login is saved for HTTPS.",
  "error.pageChanged": "The page changed, so nothing was filled.",
  "error.unsupported": "This isn't available yet",
  "error.unsupported.detail":
    "Keyward's background still runs the version from before the update. This works once Keyward starts again, such as after restarting the browser; everything else works now.",
  "common.close": "Close",
  "common.undo": "Undo",
  "error.noCode": "This login has no verification code.",
  "error.noPassword": "This login has no saved password.",
  "error.invalidCodeKey": "The saved authenticator key can't be read.",
  "error.noSetup":
    "There's no verification code to set up. Right-click the QR code on the page again.",
  "error.notEditable":
    "This login can't be changed here. Use the password manager's own app.",
  "error.apple.unavailable":
    "Can't connect to Passwords. It needs Chrome on macOS and the system's password helper.",
  "error.apple.disabled": "Passwords is turned off in settings.",
  "error.apple.wrongCode": "The code is not correct.",
  "error.apple.refused": "The Mac refused to pair.",
  "error.apple.protocol": "Pairing failed. Start again.",
  "error.apple.unsupported":
    "This Mac's password helper version is not supported.",
  "error.apple.noPairing": "The pairing has expired. Start again.",
  "error.apple.notSaved":
    "Passwords doesn't have this login. It may have been cancelled in the confirmation on the Mac.",
  "error.apple.usernameUnchanged":
    "Passwords didn't change the username. It changes a username only together with a new password.",
  "error.apple.saveUnconfirmed":
    "Can't tell whether Passwords saved this login. Check it in the Passwords app.",
  "error.apple.emptyUsername": "Passwords needs a username.",
  "error.apple.emptyPassword": "Passwords needs a password.",
  "error.apple.unsupportedSite":
    "Passwords can't save logins for this address.",
  "error.apple.ambiguousCode":
    "Passwords has several verification codes for this username on this site. Copy the code in the Passwords app.",
  "error.apple.query": "The Passwords request failed.",
  "error.bitwarden.wrongPassword": "The master password is not correct.",
  "error.bitwarden.auth": "The email, master password or code is not correct.",
  "error.bitwarden.signedOut":
    "The server signed this account out. Sign in again.",
  "error.bitwarden.noPendingSignIn": "The sign-in has expired. Start again.",
  "error.bitwarden.method": "This verification method is not supported.",
  "error.bitwarden.reprompt":
    "This item asks for the master password again. Open it in the Keyward popup and enter the master password; it can then be used for 5 minutes.",
  "error.bitwarden.noData": "Nothing has been synced yet. Try again shortly.",
  "error.bitwarden.passkeyRejected": "The server did not accept the passkey.",
  "error.bitwarden.securityKeyRejected":
    "The server did not accept the passkey or security key. Try again, or choose another verification method.",
  "error.bitwarden.passkeyNoEncryption":
    'This passkey can\'t unlock the vault. Turn on "Use for vault encryption" for it in the Bitwarden web app, or use the master password.',
  "error.bitwarden.noMasterPassword":
    "Keyward unlocks accounts with their master password, and this account has none.",
  "error.bitwarden.api": "The server returned an error: {message}",
  "error.other": "Something went wrong: {message}",
  "pairing.wrongCodeRestarted":
    "The code is not correct. The Mac now shows a new code; enter that one.",
  "pairing.enterCode": "Enter the six-digit code shown on the Mac.",
  "pairing.title": "Pair with this Mac",
  "pairing.newCode": "Get a new code",
  "pairing.codeLabel": "Six-digit code",
  "pairing.connecting": "Connecting to Passwords…",
  "pairing.paired": "Paired.",
  "pairing.setUp.title": "Set up Passwords",
  "unlock.noAccount": "No Bitwarden account is signed in yet.",
  "unlock.signIn": "Sign in",
  "unlock.title": "Unlock Bitwarden",
  "unlock.server": "Server: {host}",
  "unlock.accountLabel": "Account to unlock",
  "unlock.masterPassword": "Master password",
  "unlock.enterPassword": "Enter the master password.",
  "unlock.unlock": "Unlock",
  "unlock.busy": "Unlocking…",
  "unlock.passkey": "Unlock with a passkey",
  "unlock.fromVault": "Unlock with {vault}",
  "unlock.alreadyUnlocked":
    "This account is unlocked. Choosing another account doesn't lock it again.",
} as const

export const zhCN: Record<keyof typeof en, string> = {
  "common.applePasswords": "Passwords",
  "common.bitwarden": "Bitwarden",
  "common.noUsername": "（无用户名）",
  "common.loading": "正在加载…",
  "common.noSaveTarget": "没有可保存的位置",
  "vault.failed": "读取失败",
  "vault.unavailable": "不可用",
  "vault.setUpDetail": "在终端运行一条命令",

  "error.forbidden": "不允许执行这个操作。",
  "error.locked": "需要先配对或解锁。",
  "error.network": "无法连接服务器。",
  "error.invalidInput": "输入的内容无效。",
  "error.invalidSite": "请输入有效的网址。",
  "error.notFound": "找不到这个条目。",
  "error.unknownVault": "这个密码库当前不可用。",
  "error.notWebPage": "当前页面不是网页。",
  "error.fillDisabled": "这个页面不允许填充。",
  "error.linkIneffective": "这条登录无法用于当前网站。",
  "error.insecureHttp":
    "当前页面使用未加密的 HTTP，而这条登录保存的是 HTTPS 地址。",
  "error.pageChanged": "页面已经变化，没有填入。",
  "error.unsupported": "这项功能暂时不能用",
  "error.unsupported.detail":
    "Keyward 的后台还在运行更新前的版本。Keyward 下次启动后（比如重启浏览器）就能用，其他功能现在照常可用。",
  "common.close": "关闭",
  "common.undo": "撤销",
  "error.noCode": "这个登录没有验证码。",
  "error.noPassword": "这个登录没有保存密码。",
  "error.invalidCodeKey": "无法读取保存的验证器密钥。",
  "error.noSetup": "没有待设置的验证码，请在网页上重新右键二维码。",
  "error.notEditable":
    "这条登录不能在这里修改，请到密码管理器自己的应用里修改。",
  "error.apple.unavailable":
    "无法连接 Passwords 。需要 macOS 上的 Chrome 和系统自带的密码组件。",
  "error.apple.disabled": "Passwords 已在设置中关闭。",
  "error.apple.wrongCode": "验证码不正确。",
  "error.apple.refused": "Mac 拒绝了这次配对。",
  "error.apple.protocol": "配对失败，请重新开始。",
  "error.apple.unsupported": "这台 Mac 的密码组件版本不受支持。",
  "error.apple.noPairing": "配对已失效，请重新开始。",
  "error.apple.notSaved":
    "Passwords 里没有找到这个登录，可能在 Mac 的确认窗口里取消了。",
  "error.apple.usernameUnchanged":
    "Passwords 没有更改用户名。用户名只能和新密码一起更改。",
  "error.apple.saveUnconfirmed":
    "无法确认 Passwords 是否保存了这个登录，请到 Passwords App 里查看。",
  "error.apple.emptyUsername": "Passwords 需要填写用户名。",
  "error.apple.emptyPassword": "Passwords 需要填写密码。",
  "error.apple.unsupportedSite": "Passwords 不能保存这个地址的登录。",
  "error.apple.ambiguousCode":
    "Passwords 里这个网站有多条同一用户名的验证码，请在 Passwords App 里复制验证码。",
  "error.apple.query": "Passwords 请求失败。",
  "error.bitwarden.wrongPassword": "主密码不正确。",
  "error.bitwarden.auth": "邮箱、主密码或验证码不正确。",
  "error.bitwarden.signedOut": "服务器已让这个账号退出，请重新登录。",
  "error.bitwarden.noPendingSignIn": "登录已过期，请重新开始。",
  "error.bitwarden.method": "不支持这种验证方式。",
  "error.bitwarden.reprompt":
    "这个条目设置了重新询问主密码。请在 Keyward 弹窗里打开它并输入主密码，之后 5 分钟内可以使用。",
  "error.bitwarden.noData": "还没有同步到数据，请稍后重试。",
  "error.bitwarden.passkeyRejected": "服务器没有接受这个通行密钥。",
  "error.bitwarden.securityKeyRejected":
    "服务器没有接受这个通行密钥或安全密钥。请重试，或换一种验证方式。",
  "error.bitwarden.passkeyNoEncryption":
    "这个通行密钥不能解锁密码库。请在 Bitwarden 网页版里为它开启「用于库加密」，或改用主密码。",
  "error.bitwarden.noMasterPassword":
    "Keyward 用主密码解锁账号，这个账号没有设置主密码。",
  "error.bitwarden.api": "服务器返回错误：{message}",
  "error.other": "出错了：{message}",
  "pairing.wrongCodeRestarted":
    "验证码不正确。Mac 上已显示新的验证码，请重新输入。",
  "pairing.enterCode": "输入 Mac 上显示的六位验证码。",
  "pairing.title": "与这台 Mac 配对",
  "pairing.newCode": "重新获取验证码",
  "pairing.codeLabel": "六位验证码",
  "pairing.connecting": "正在连接 Passwords…",
  "pairing.paired": "已配对。",
  "pairing.setUp.title": "设置 Passwords",
  "unlock.noAccount": "还没有登录 Bitwarden 账号。",
  "unlock.signIn": "登录",
  "unlock.title": "解锁 Bitwarden",
  "unlock.server": "服务器：{host}",
  "unlock.accountLabel": "要解锁的账号",
  "unlock.masterPassword": "主密码",
  "unlock.enterPassword": "请输入主密码。",
  "unlock.unlock": "解锁",
  "unlock.busy": "正在解锁…",
  "unlock.passkey": "使用通行密钥解锁",
  "unlock.fromVault": "使用 {vault} 解锁",
  "unlock.alreadyUnlocked": "这个账号已解锁。切换到其他账号不会让它重新锁定。",
}
