export const en = {
  "options.nav.label": "Settings sections",
  "options.nav.heading": "Settings",
  "options.nav.version": "Version {version}",

  "options.duration.seconds": "{count} seconds",
  "options.duration.oneMinute": "1 minute",
  "options.duration.minutes": "{count} minutes",
  "options.duration.oneHour": "1 hour",
  "options.duration.hours": "{count} hours",

  "options.vaults.title": "Vaults",
  "options.vaults.description":
    "Items in the popup and the in-page menu come from the vaults connected here.",
  "options.vaults.apple.description":
    "The connection isn't kept for long. When needed, enter the six-digit code shown on your Mac in the popup.",
  "options.vaults.apple.toggle": "Use Passwords",
  "options.vaults.apple.notSetUp":
    "Not set up for this browser yet. Set it up once, then turn it on.",
  "options.vaults.apple.setUp": "Set up",
  "options.vaults.apple.removal.title": "Remove the setup",
  "options.vaults.apple.removal.description":
    "Run this command in Terminal. Keyward can then no longer reach Passwords.",
  "options.vaults.bitwarden.signedInDescription":
    "You can sign in to several accounts at once, and their items are shown together. When locked, unlock each account with its master password in the popup.",
  "options.vaults.bitwarden.signedOutDescription":
    "Not signed in. Works with the official service and self-hosted servers, and you can sign in to several accounts at once.",
  "options.vaults.bitwarden.addAccount": "Add account",
  "options.vaults.bitwarden.signIn": "Sign in",
  "options.vaults.bitwarden.signOut": "Sign out",
  "options.vaults.bitwarden.rename": "Rename",
  "options.vaults.bitwarden.syncNow": "Sync now",
  "options.vaults.bitwarden.synced": "Synced",
  "options.vaults.bitwarden.syncLocked": "Unlock the account to sync it",
  "options.vaults.bitwarden.syncedAt": "Synced {time}",
  "options.vaults.bitwarden.renameTitle": "Account name",
  "options.vaults.bitwarden.renameDescription":
    "The popup and menus show this name instead of the email address. Leave it empty to show the email address.",
  "options.vaults.bitwarden.nameLabel": "Name",
  "options.vaults.bitwarden.cancel": "Cancel",
  "options.vaults.bitwarden.save": "Save",
  "options.vaults.bitwarden.signOutConfirm":
    "Sign out of {email}? You'll need your master password and two-step login code to sign in again.",
  "options.vaults.autoLock.name": "Auto-lock",
  "options.vaults.autoLock.description":
    "Lock when the extension hasn't been used for this long; you'll then need your master password again. You also need to unlock again after quitting the browser.",
  "options.vaults.autoLock.label": "Auto-lock timeout",
  "options.vaults.autoLock.onQuit": "When the browser quits",
  "options.vaults.lockOnSystemLock.name": "Lock with the computer",
  "options.vaults.lockOnSystemLock.description":
    "Lock Bitwarden accounts when the computer's screen locks. Passwords stays paired; it asks for Touch ID before each password anyway.",
  "options.vaults.lockOnSystemLock.descriptionWithoutPasswords":
    "Lock Bitwarden accounts when the computer's screen locks.",
  "options.vaults.saveTarget.title": "Save location",
  "options.vaults.saveTarget.name": "Save new logins to",
  "options.vaults.saveTarget.description":
    "You can still choose another location in the save prompt.",

  "options.fill.title": "Fill and save",
  "options.fill.description":
    "Applies to all sites. You can override it per site in site rules.",
  "options.fill.menu.title": "In-page menu",
  "options.fill.menuTrigger.name": "When to show the menu",
  "options.fill.menuTrigger.description":
    "The icon appears in the fields of login and sign-up forms. If you choose On icon click, the menu won't pop up by itself and cover the page. If you choose Off, fields get no icon, and you fill from the toolbar button, the keyboard shortcut or the right-click menu.",
  "options.fill.menuTrigger.click": "On icon click",
  "options.fill.menuTrigger.focus": "On field focus",
  "options.fill.menuTrigger.off": "Off",
  "options.fill.crossSiteFrames.name": "Show in frames from other sites",
  "options.fill.crossSiteFrames.description":
    "Also offer logins in a login form another site embeds, matched to that site. Frames of the page's own site, such as Apple's sign-in, always get them.",
  "options.fill.contextMenu.name": "Right-click menu",
  "options.fill.contextMenu.description":
    "Fill the page's logins, copy their usernames, passwords and verification codes, or generate a password from the browser's right-click menu.",
  "options.fill.takeOverPasskeys.name": "Offer passkeys in the menu",
  "options.fill.takeOverPasskeys.description":
    "When a site offers passkey sign-in, Chrome's passkey list under the field is replaced by \"Sign in with a passkey\" in the menu, which opens Chrome's passkey dialog.",
  "options.fill.httpAuth.name": "Sign in through the browser's dialog",
  "options.fill.httpAuth.description":
    "When a site, such as a router's admin page, asks for a login in the browser's own sign-in dialog, Keyward opens first with the site's logins. Choose one to sign in, or go on to the browser's dialog.",
  "options.fill.autofill.title": "Autofill",
  "options.fill.autoSubmit.name": "Submit after filling",
  "options.fill.autoSubmit.description":
    "Submit the login form after filling in the username and password. Works only with regular forms that have a submit button.",
  "options.fill.save.title": "Saving",
  "options.fill.askSave.name": "Ask to save new logins",
  "options.fill.askSave.description":
    "Show a save prompt after a login or sign-up form is submitted. Submissions on some sites may not be detected.",
  "options.fill.askUpdate.name": "Ask to update changed passwords",
  "options.fill.askUpdate.description":
    "Show an update prompt when the submitted password differs from the saved one.",
  "options.fill.takeOverSaving.name": "Take over the browser's password saving",
  "options.fill.takeOverSaving.description":
    "Turn off the browser's own offer to save passwords, so only Keyward asks. The browser's settings show that Keyward controls this.",
  "options.fill.takeOverSaving.otherExtension":
    "Another extension, such as iCloud Passwords, controls this setting, so it has no effect. Turn that extension off for Keyward to take over.",
  "options.fill.takeOverSaving.policy":
    "This browser does not let extensions change this setting.",
  "options.fill.clipboard.title": "Clipboard",
  "options.fill.clipboardClear.name": "Clear clipboard automatically",
  "options.fill.clipboardClear.description":
    "After you copy a password, the clipboard is overwritten with empty content once this time has passed. History kept by the system or clipboard tools isn't affected.",
  "options.fill.clipboardClear.label": "Time before clearing the clipboard",
  "options.fill.clipboardClear.never": "Never",

  "options.sites.title": "Site rules",
  "options.sites.description":
    "Decide how items match web addresses, and override the default behavior per site.",
  "options.sites.match.domain": "Base domain",
  "options.sites.match.host": "Host",
  "options.sites.match.startsWith": "Starts with",
  "options.sites.match.exact": "Exact",
  "options.sites.match.regularExpression": "Regular expression",
  "options.sites.match.never": "Never",
  "options.sites.match.default": "Default",
  "options.sites.match.defaultWith": "Default ({match})",
  "options.sites.match.bySystem": "Decided by the system",
  "options.sites.provider.all": "All",
  "options.sites.behavior.default": "Default",
  "options.sites.behavior.menuOnClick": "Show menu on icon click",
  "options.sites.behavior.menuOnFocus": "Show menu on field focus",
  "options.sites.behavior.menuOff": "Don't show the menu",
  "options.sites.behavior.noSave": "Don't ask to save",
  "options.sites.behavior.disabled": "Don't fill or ask to save",
  "options.sites.defaultMatch.name": "Default match detection",
  "options.sites.defaultMatch.description":
    "Applies to Bitwarden items. Matching for Passwords is decided by the system.",
  "options.sites.rules.title": "Per-site overrides",
  "options.sites.rules.add": "Add rule",
  "options.sites.rules.site": "Website",
  "options.sites.rules.match": "Match detection",
  "options.sites.rules.provider": "Vault",
  "options.sites.rules.behavior": "Behavior",
  "options.sites.rules.actions": "Actions",
  "options.sites.rules.delete": "Delete rule for {host}",
  "options.sites.rules.edit": "Edit rule for {host}",
  "options.sites.ruleDialog.editTitle": "Edit rule",
  "options.sites.rules.empty": "No rules yet.",
  "options.sites.ruleDialog.description":
    "Applies to this host and its subdomains. Supports * and ? wildcards, or toggle .* for regex.",
  "options.sites.ruleDialog.regexDescription":
    "Matches the page hostname as a case-insensitive regular expression.",
  "options.sites.ruleDialog.useRegex": "Use regular expression",
  "options.sites.ruleDialog.regexLabel": "Hostname regex",
  "options.sites.ruleDialog.regexPlaceholder": "^.*-staging\\.example\\.com$",
  "options.sites.ruleDialog.invalidRegex": "Invalid regular expression.",
  "options.sites.rules.globBadge": "glob",
  "options.sites.rules.regexBadge": "regex",
  "options.sites.ruleDialog.saveTargets": "Default save vaults",
  "options.sites.ruleDialog.saveTargetsHint":
    "Leave unchecked to use the global default. Check multiple vaults to save to all of them at once.",
  "options.vaults.tools.title": "Backup and migration",
  "options.vaults.backup.name": "Encrypted offline backup",
  "options.vaults.backup.description":
    "Export an unlocked Bitwarden vault encrypted with PBKDF2 and AES-256-GCM. No plaintext touches disk.",
  "options.vaults.backup.export": "Export backup",
  "options.vaults.backup.verify": "Verify backup",
  "options.vaults.backup.dialogTitle": "Export encrypted backup",
  "options.vaults.backup.dialogDescription":
    "Choose an unlocked Bitwarden vault and a backup passphrase (at least 8 characters).",
  "options.vaults.backup.vault": "Vault",
  "options.vaults.backup.passphrase": "Backup passphrase",
  "options.vaults.backup.confirmPassphrase": "Confirm passphrase",
  "options.vaults.backup.mismatch": "Passphrases do not match.",
  "options.vaults.backup.tooShort": "Use at least 8 characters.",
  "options.vaults.backup.exported":
    "Exported {logins} logins and {notes} notes.",
  "options.vaults.backup.verifyTitle": "Verify encrypted backup",
  "options.vaults.backup.verifyDescription":
    "Check passphrase and integrity in memory without saving plaintext.",
  "options.vaults.backup.chooseFile": "Choose backup JSON",
  "options.vaults.backup.verified":
    "Verified ({vault}): {logins} logins, {notes} notes, {folders} folders.",
  "options.vaults.backup.verifyFailed":
    "Verification failed: wrong passphrase or invalid backup file.",
  "options.vaults.migrate.name": "Batch migrate folders",
  "options.vaults.migrate.description":
    "Copy or move an entire folder (including passkeys, TOTP and notes) between unlocked Bitwarden accounts.",
  "options.vaults.migrate.button": "Migrate",
  "options.vaults.migrate.title": "Batch migrate between Bitwarden vaults",
  "options.vaults.migrate.source": "Source vault",
  "options.vaults.migrate.destination": "Destination vault",
  "options.vaults.migrate.folder": "Folder",
  "options.vaults.migrate.allItems": "Entire vault",
  "options.vaults.migrate.noFolder": "No folder",
  "options.vaults.migrate.includeSubfolders": "Include subfolders",
  "options.vaults.migrate.conflict": "When destination has same login",
  "options.vaults.migrate.skip": "Skip",
  "options.vaults.migrate.update": "Update password",
  "options.vaults.migrate.create": "Save copy",
  "options.vaults.migrate.move": "Move (trash source items after transfer)",
  "options.vaults.migrate.start": "Start migration",
  "options.vaults.migrate.running": "Migrating…",
  "options.vaults.migrate.done":
    "Done: {created} created, {updated} updated, {skipped} skipped, {failed} failed.",
  "options.vaults.tools.needUnlocked":
    "Unlock at least one Bitwarden account first.",
  "options.vaults.tools.needTwoUnlocked":
    "Unlock two Bitwarden accounts to migrate between them.",
  "options.sites.domains.title": "Equivalent domains",
  "options.sites.domains.add": "Add group",
  "options.sites.domains.separator": ", ",
  "options.sites.domains.description":
    "Domains in the same group share items. Saving a new login still uses the page's own domain.",
  "options.sites.domains.delete": "Delete this group of equivalent domains",
  "options.sites.domains.edit": "Edit this group of equivalent domains",
  "options.sites.domains.editChip": "Click to edit",
  "options.sites.domains.empty": "No equivalent domains yet.",
  "options.sites.domainDialog.title": "Add equivalent domains",
  "options.sites.domainDialog.editTitle": "Edit equivalent domains",
  "options.sites.domainDialog.description":
    "Add domains that share accounts. Supports * and ? wildcards, or toggle .* for regex.",
  "options.sites.domainDialog.input": "Domain",
  "options.sites.domainDialog.placeholder": "example.com or *.example.net",
  "options.sites.domainDialog.addDomain": "Add",
  "options.sites.domainDialog.removeDomain": "Remove {domain}",
  "options.sites.domainDialog.invalid":
    "Enter a valid domain or wildcard pattern.",
  "options.sites.domainDialog.duplicate": "{domain} is already in this group.",
  "options.sites.domainDialog.needTwo":
    "Add at least two domains, or a wildcard/regex pattern, to save.",
  "options.sites.dialog.cancel": "Cancel",
  "options.sites.dialog.add": "Add",
  "options.sites.dialog.save": "Save",

  "options.keys.title": "Shortcuts and appearance",
  "options.keys.shortcuts.title": "Keyboard shortcuts",
  "options.keys.shortcuts.change": "Change in browser",
  "options.keys.shortcuts.description":
    "Keyboard shortcuts are managed by the browser. The keys currently in effect are shown here.",
  "options.keys.shortcuts.notSet": "Not set",
  "options.keys.command.openPopup": "Open popup",
  "options.keys.command.fillFirst":
    "Fill a login for the current site; press again for the next",
  "options.keys.command.openGenerator": "Open generator",
  "options.keys.command.lockAll": "Lock all vaults",
  "options.keys.appearance.title": "Appearance",
  "options.keys.theme.name": "Theme",
  "options.keys.theme.system": "Follow system",
  "options.keys.theme.light": "Light",
  "options.keys.theme.dark": "Dark",
  "options.keys.density.name": "List density",
  "options.keys.density.description":
    "In compact mode, the account name and the site (for Bitwarden, the item name) share one line, so more items fit on screen.",
  "options.keys.density.standard": "Standard",
  "options.keys.density.compact": "Compact",
  "options.keys.loginCountBadge.name": "Login count on the toolbar icon",
  "options.keys.loginCountBadge.description":
    "Shows on Keyward's toolbar icon how many logins the current page has.",
  "options.keys.language.name": "Language",
  "options.keys.language.system": "Follow browser",
  "options.keys.language.zhCN": "简体中文",
  "options.keys.language.en": "English",
  "options.keys.file.title": "Settings file",
  "options.keys.export.name": "Export settings",
  "options.keys.export.description":
    "Export site rules and fill options as a JSON file. No passwords are included.",
  "options.keys.export.button": "Export",
  "options.keys.import.name": "Import settings",
  "options.keys.import.description":
    "Importing replaces the current site rules and fill options.",
  "options.keys.import.button": "Choose file",
  "options.keys.import.done": "Imported.",
  "options.keys.import.failed":
    "Couldn't import: the file isn't a Keyward settings export.",

  "options.passwordsSetup.title": "Connect Passwords",
  "options.passwordsSetup.setUp.description":
    "Run this command in Terminal once. It needs no administrator password and installs nothing.",
  "options.passwordsSetup.copy": "Copy command",
  "options.passwordsSetup.copied": "Copied",
  "options.passwordsSetup.terminal":
    "To open Terminal, press ⌘ Space, type Terminal and press Return. Paste the command there and press Return.",
  "options.passwordsSetup.checking": "Checking this Mac…",
  "options.passwordsSetup.otherExtension":
    "This Mac is set up for another copy of Keyward. Run the command again for this one.",
  "options.passwordsSetup.helperStopped":
    "The Passwords helper stopped without answering. It needs macOS 14 or later.",
  "options.passwordsSetup.checkAgain": "Check again",
  "options.passwordsSetup.notMac": "Passwords is only available on macOS.",
  "options.passwordsSetup.details": "What the command does",
  "options.passwordsSetup.detailsText":
    "It finds the Passwords helper that comes with macOS and writes keyward.passwords.json into the NativeMessagingHosts folder of each supported browser on this Mac. The file lets only this extension start the helper. The Vaults settings show how to remove it.",
  "options.passwordsSetup.viewScript": "View the script",
  "options.passwordsSetup.connected":
    "Passwords is on. The first time you use it, Keyward asks for the six-digit code your Mac shows. You can close this page.",
  "options.passwordsSetup.link.connecting": "Connecting…",
  "options.passwordsSetup.link.stopped": "Not connected",
  "options.passwordsSetup.link.connected": "Connected",

  "welcome.title": "Welcome to Keyward",
  "welcome.description":
    "Connect Passwords, Bitwarden or both to fill passwords and verification codes on the web.",
  "welcome.descriptionWithoutPasswords":
    "Sign in to Bitwarden to fill passwords and verification codes on the web.",
  "welcome.connect": "Connect",
  "welcome.signIn": "Sign in",
  "welcome.cancel": "Cancel",
  "welcome.connected": "Connected",
  "welcome.signedIn": "Signed in",
  "welcome.apple.description":
    "Use the passwords and codes saved in the Passwords app on this Mac.",
  "welcome.apple.connected":
    "The first time you use it, Keyward asks for the six-digit code your Mac shows.",
  "welcome.bitwarden.description":
    "Sign in to an account on bitwarden.com or your own server.",
  "welcome.pin.title": "Pin Keyward to the toolbar",
  "welcome.pin.description":
    "Click the puzzle piece at the top right of the browser, then the pin next to Keyward.",
  "welcome.pin.done": "Keyward's icon is on the toolbar, one click away.",
  "welcome.pin.pinned": "Pinned",
  "welcome.open": "Open Keyward",
  "welcome.tip":
    "On a sign-in page, the Keyward icon in the field fills it as well.",
  "welcome.connectFirst": "Connect a vault first.",

  "options.onboard.title": "Sign in to Bitwarden",
  "options.onboard.description":
    "After signing in, the account is unlocked with its master password.",
  "options.onboard.backToSettings": "Back to settings",
  "options.onboard.method.securityKey": "Passkey or security key",
  "options.onboard.method.securityKeyHint":
    "A small window of the server's web vault opens to ask for it and closes once you are done.",
  "options.onboard.method.authenticator": "Authenticator app",
  "options.onboard.method.authenticatorHint":
    "Enter the code shown in your authenticator app.",
  "options.onboard.method.email": "Email",
  "options.onboard.method.emailHint":
    "A code has been sent to your account email.",
  "options.onboard.method.recoveryCode": "Recovery code",
  "options.onboard.method.recoveryCodeHint":
    "Enter the recovery code you saved when you turned on two-step login.",
  "options.onboard.method.newDevice": "New device verification",
  "options.onboard.method.newDeviceHint":
    "The server has sent a code to your account email to confirm this new device.",
  "options.onboard.secondStep.method": "Verification method",
  "options.onboard.secondStep.code": "Code",
  "options.onboard.secondStep.submit": "Verify and sign in",
  "options.onboard.secondStep.useSecurityKey":
    "Continue with a passkey or security key",
  "options.onboard.secondStep.startOver": "Start over",
  "options.onboard.signIn.selfHosted": "Self-hosted",
  "options.onboard.signIn.serverUrl": "Server URL",
  "options.onboard.server.accessing": "Accessing:",
  "options.onboard.server.addSelfHosted": "Add self-hosted server…",
  "options.onboard.server.label": "Server: {host}",
  "options.onboard.server.dialogTitle": "Self-hosted environment",
  "options.onboard.server.dialogDescription":
    "The address of your Bitwarden server, such as https://vault.example.com.",
  "options.onboard.server.custom": "Custom environment",
  "options.onboard.server.customDescription":
    "Only needed when the API or identity service runs at an address of its own. Left empty, each follows the server URL.",
  "options.onboard.server.api": "API server URL",
  "options.onboard.server.identity": "Identity server URL",
  "options.onboard.server.invalid": "This isn't a valid web address.",
  "options.onboard.server.save": "Save",
  "options.onboard.server.cancel": "Cancel",
  "options.onboard.signIn.email": "Email",
  "options.onboard.signIn.masterPassword": "Master password",
  "options.onboard.signIn.submit": "Sign in",
  "options.onboard.signIn.busy": "Signing in…",
  "options.onboard.signIn.passkey": "Sign in with a passkey",
} as const

export const zhCN: Record<keyof typeof en, string> = {
  "options.nav.label": "设置分区",
  "options.nav.heading": "设置",
  "options.nav.version": "版本 {version}",

  "options.duration.seconds": "{count} 秒",
  "options.duration.oneMinute": "1 分钟",
  "options.duration.minutes": "{count} 分钟",
  "options.duration.oneHour": "1 小时",
  "options.duration.hours": "{count} 小时",

  "options.vaults.title": "密码库",
  "options.vaults.description":
    "弹窗和页面内菜单里的条目来自这里连接的密码库。",
  "options.vaults.apple.description":
    "连接不会长期保留，需要时在弹窗里输入 Mac 上显示的六位验证码。",
  "options.vaults.apple.toggle": "使用 Passwords",
  "options.vaults.apple.notSetUp": "这个浏览器还没设置。设置一次后才能打开。",
  "options.vaults.apple.setUp": "设置",
  "options.vaults.apple.removal.title": "移除本机设置",
  "options.vaults.apple.removal.description":
    "在终端运行下面的命令。之后 Keyward 就不能再连接 Passwords。",
  "options.vaults.bitwarden.signedInDescription":
    "可以同时登录多个账号，条目一起显示。锁定后在弹窗里逐个输入主密码解锁。",
  "options.vaults.bitwarden.signedOutDescription":
    "尚未登录。支持官方服务和自建服务器，可以同时登录多个账号。",
  "options.vaults.bitwarden.addAccount": "添加账号",
  "options.vaults.bitwarden.signIn": "登录",
  "options.vaults.bitwarden.signOut": "退出登录",
  "options.vaults.bitwarden.rename": "重命名",
  "options.vaults.bitwarden.syncNow": "立即同步",
  "options.vaults.bitwarden.synced": "已同步",
  "options.vaults.bitwarden.syncLocked": "解锁账号后才能同步",
  "options.vaults.bitwarden.syncedAt": "{time} 同步",
  "options.vaults.bitwarden.renameTitle": "账号名称",
  "options.vaults.bitwarden.renameDescription":
    "弹窗和菜单里用这个名称代替邮箱显示。留空则显示邮箱。",
  "options.vaults.bitwarden.nameLabel": "名称",
  "options.vaults.bitwarden.cancel": "取消",
  "options.vaults.bitwarden.save": "保存",
  "options.vaults.bitwarden.signOutConfirm":
    "退出 {email}？之后需要重新输入主密码和两步验证码登录。",
  "options.vaults.autoLock.name": "自动锁定",
  "options.vaults.autoLock.description":
    "超过这段时间没有使用插件就锁定，之后需要再次输入主密码。退出浏览器后也要重新解锁。",
  "options.vaults.autoLock.label": "自动锁定时间",
  "options.vaults.autoLock.onQuit": "退出浏览器时",
  "options.vaults.lockOnSystemLock.name": "电脑锁屏时锁定",
  "options.vaults.lockOnSystemLock.description":
    "电脑锁屏时锁定 Bitwarden 账号。Passwords 保持配对，它每次取密码都会要求触控 ID。",
  "options.vaults.lockOnSystemLock.descriptionWithoutPasswords":
    "电脑锁屏时锁定 Bitwarden 账号。",
  "options.vaults.saveTarget.title": "保存位置",
  "options.vaults.saveTarget.name": "新登录默认保存到",
  "options.vaults.saveTarget.description": "保存提示里仍可临时改选。",

  "options.fill.title": "填充与保存",
  "options.fill.description": "对所有站点生效，可在站点规则里按站点覆盖。",
  "options.fill.menu.title": "页面内菜单",
  "options.fill.menuTrigger.name": "何时显示候选菜单",
  "options.fill.menuTrigger.description":
    "图标显示在登录和注册表单的输入框里。选择点击图标时，菜单不会自动弹出遮挡页面。选择不显示时，输入框里没有图标，从工具栏按钮、快捷键或右键菜单填充。",
  "options.fill.menuTrigger.click": "点击图标时",
  "options.fill.menuTrigger.focus": "输入框获得焦点时",
  "options.fill.menuTrigger.off": "不显示",
  "options.fill.crossSiteFrames.name": "在其他网站的框架中显示",
  "options.fill.crossSiteFrames.description":
    "登录框是从其他网站嵌进来的，也提供候选，按那个网站匹配。同一网站的框架（例如 Apple 的登录框）始终提供。",
  "options.fill.contextMenu.name": "右键菜单",
  "options.fill.contextMenu.description":
    "在浏览器的右键菜单里填充当前页面的登录，复制用户名、密码和验证码，或生成密码。",
  "options.fill.takeOverPasskeys.name": "在菜单里提供通行密钥",
  "options.fill.takeOverPasskeys.description":
    "网站支持通行密钥登录时，Chrome 不再在输入框下弹出通行密钥列表，改为在菜单里点「使用通行密钥登录」，再由 Chrome 的通行密钥窗口验证。",
  "options.fill.httpAuth.name": "接管浏览器的登录对话框",
  "options.fill.httpAuth.description":
    "网站（如路由器管理页）用浏览器自带的登录对话框要求登录时，先打开 Keyward 列出这个网站的登录，选中一个即可登录，也可以继续用浏览器的对话框。",
  "options.fill.autofill.title": "自动填充",
  "options.fill.autoSubmit.name": "填充后自动提交",
  "options.fill.autoSubmit.description":
    "填入用户名和密码后提交登录表单。只对有提交按钮的普通表单有效。",
  "options.fill.save.title": "保存",
  "options.fill.askSave.name": "询问保存新登录",
  "options.fill.askSave.description":
    "检测到登录或注册表单提交后显示保存提示，个别站点可能检测不到。",
  "options.fill.askUpdate.name": "询问更新已变更的密码",
  "options.fill.askUpdate.description":
    "提交的密码与已保存的不一致时显示更新提示。",
  "options.fill.takeOverSaving.name": "接管浏览器的密码保存",
  "options.fill.takeOverSaving.description":
    "关闭浏览器自带的「提示保存密码」，只由 Keyward 询问。浏览器设置里会显示这项由 Keyward 控制。",
  "options.fill.takeOverSaving.otherExtension":
    "另一个插件（例如 Passwords）正在控制这项设置，所以这里暂时不生效。停用那个插件后 Keyward 才能接管。",
  "options.fill.takeOverSaving.policy": "这个浏览器不允许插件修改这项设置。",
  "options.fill.clipboard.title": "剪贴板",
  "options.fill.clipboardClear.name": "自动覆盖剪贴板",
  "options.fill.clipboardClear.description":
    "复制密码后，经过这段时间用空内容覆盖剪贴板。系统或剪贴板工具留存的历史不受影响。",
  "options.fill.clipboardClear.label": "覆盖剪贴板前的等待时间",
  "options.fill.clipboardClear.never": "从不",

  "options.sites.title": "站点规则",
  "options.sites.description": "决定条目与网址如何匹配，并按站点覆盖默认行为。",
  "options.sites.match.domain": "主域名",
  "options.sites.match.host": "主机名",
  "options.sites.match.startsWith": "开头一致",
  "options.sites.match.exact": "完全一致",
  "options.sites.match.regularExpression": "正则表达式",
  "options.sites.match.never": "从不匹配",
  "options.sites.match.default": "默认",
  "options.sites.match.defaultWith": "默认（{match}）",
  "options.sites.match.bySystem": "由系统决定",
  "options.sites.provider.all": "全部",
  "options.sites.behavior.default": "默认",
  "options.sites.behavior.menuOnClick": "点击图标时显示菜单",
  "options.sites.behavior.menuOnFocus": "获得焦点时显示菜单",
  "options.sites.behavior.menuOff": "不显示菜单",
  "options.sites.behavior.noSave": "不询问保存",
  "options.sites.behavior.disabled": "不填充，不询问保存",
  "options.sites.defaultMatch.name": "默认匹配方式",
  "options.sites.defaultMatch.description":
    "对 Bitwarden 条目生效。Passwords 的匹配由系统决定。",
  "options.sites.rules.title": "按站点覆盖",
  "options.sites.rules.add": "添加规则",
  "options.sites.rules.site": "网址",
  "options.sites.rules.match": "匹配方式",
  "options.sites.rules.provider": "密码库",
  "options.sites.rules.behavior": "行为",
  "options.sites.rules.actions": "操作",
  "options.sites.rules.delete": "删除 {host} 的规则",
  "options.sites.rules.edit": "编辑 {host} 的规则",
  "options.sites.ruleDialog.editTitle": "编辑规则",
  "options.sites.rules.empty": "还没有规则。",
  "options.sites.ruleDialog.description":
    "对主机名及子域名生效；支持 *、? 通配符，点右侧 .* 可切正则。",
  "options.sites.ruleDialog.regexDescription":
    "按不区分大小写的正则表达式匹配页面主机名。",
  "options.sites.ruleDialog.useRegex": "使用正则表达式",
  "options.sites.ruleDialog.regexLabel": "主机名正则",
  "options.sites.ruleDialog.regexPlaceholder": "^.*-staging\\.example\\.com$",
  "options.sites.ruleDialog.invalidRegex": "正则表达式语法无效。",
  "options.sites.rules.globBadge": "通配",
  "options.sites.rules.regexBadge": "正则",
  "options.sites.ruleDialog.saveTargets": "默认保存密码库",
  "options.sites.ruleDialog.saveTargetsHint":
    "不勾选则沿用全局默认；可多选以在此类站点自动双写。",
  "options.vaults.tools.title": "备份与迁移",
  "options.vaults.backup.name": "加密离线备份",
  "options.vaults.backup.description":
    "用自定义口令（PBKDF2 + AES-256-GCM）导出已解锁的 Bitwarden 密码库，全程不落明文。",
  "options.vaults.backup.export": "导出备份",
  "options.vaults.backup.verify": "验证备份",
  "options.vaults.backup.dialogTitle": "导出加密离线备份",
  "options.vaults.backup.dialogDescription":
    "选择已解锁的 Bitwarden 账号，并设置至少 8 位的备份口令。",
  "options.vaults.backup.vault": "密码库",
  "options.vaults.backup.passphrase": "备份口令",
  "options.vaults.backup.confirmPassphrase": "确认口令",
  "options.vaults.backup.mismatch": "两次输入的口令不一致。",
  "options.vaults.backup.tooShort": "口令至少需要 8 位字符。",
  "options.vaults.backup.exported":
    "已加密导出 {logins} 条登录和 {notes} 条笔记。",
  "options.vaults.backup.verifyTitle": "验证加密备份文件",
  "options.vaults.backup.verifyDescription":
    "在内存中校验备份口令与数据完整性，不写出明文。",
  "options.vaults.backup.chooseFile": "选择备份 JSON 文件",
  "options.vaults.backup.verified":
    "验证通过（{vault}）：{logins} 条登录、{notes} 条笔记、{folders} 个文件夹。",
  "options.vaults.backup.verifyFailed": "验证失败：口令错误或备份文件无效。",
  "options.vaults.migrate.name": "按文件夹批量迁移",
  "options.vaults.migrate.description":
    "在多个已解锁的 Bitwarden 账号间整文件夹复制或移动（含通行密钥、TOTP 与安全笔记）。",
  "options.vaults.migrate.button": "批量迁移",
  "options.vaults.migrate.title": "Bitwarden 账号间批量迁移",
  "options.vaults.migrate.source": "源密码库",
  "options.vaults.migrate.destination": "目标密码库",
  "options.vaults.migrate.folder": "文件夹",
  "options.vaults.migrate.allItems": "整个密码库",
  "options.vaults.migrate.noFolder": "无文件夹",
  "options.vaults.migrate.includeSubfolders": "包含子文件夹",
  "options.vaults.migrate.conflict": "目标库已有同名账号时",
  "options.vaults.migrate.skip": "跳过",
  "options.vaults.migrate.update": "覆盖更新密码",
  "options.vaults.migrate.create": "另存副本",
  "options.vaults.migrate.move": "移动（迁移成功后将源条目移入回收站）",
  "options.vaults.migrate.start": "开始迁移",
  "options.vaults.migrate.running": "迁移中…",
  "options.vaults.migrate.done":
    "迁移完成：新建 {created}、更新 {updated}、跳过 {skipped}、失败 {failed}。",
  "options.vaults.tools.needUnlocked": "请先解锁至少一个 Bitwarden 账号。",
  "options.vaults.tools.needTwoUnlocked":
    "需要同时解锁两个 Bitwarden 账号才能批量迁移。",
  "options.sites.domains.title": "等价域名",
  "options.sites.domains.add": "添加一组",
  "options.sites.domains.separator": "、",
  "options.sites.domains.description":
    "同一组里的域名共用条目。保存新登录时仍记在当前网页的域名下。",
  "options.sites.domains.delete": "删除这一组等价域名",
  "options.sites.domains.edit": "编辑这一组等价域名",
  "options.sites.domains.editChip": "点击修改",
  "options.sites.domains.empty": "还没有等价域名。",
  "options.sites.domainDialog.title": "添加等价域名",
  "options.sites.domainDialog.editTitle": "编辑等价域名",
  "options.sites.domainDialog.description":
    "添加共用账号的域名；支持 *、? 通配符，点右侧 .* 可切正则。",
  "options.sites.domainDialog.input": "域名",
  "options.sites.domainDialog.placeholder": "example.com 或 *.example.net",
  "options.sites.domainDialog.addDomain": "加入",
  "options.sites.domainDialog.removeDomain": "移除 {domain}",
  "options.sites.domainDialog.invalid": "请输入有效的域名或通配符模式。",
  "options.sites.domainDialog.duplicate": "{domain} 已在这组里。",
  "options.sites.domainDialog.needTwo":
    "至少添加两个不同域名，或一条通配符/正则才能保存。",
  "options.sites.dialog.cancel": "取消",
  "options.sites.dialog.add": "添加",
  "options.sites.dialog.save": "保存",

  "options.keys.title": "快捷键与外观",
  "options.keys.shortcuts.title": "快捷键",
  "options.keys.shortcuts.change": "在浏览器中修改",
  "options.keys.shortcuts.description":
    "快捷键由浏览器管理，这里显示当前生效的按键。",
  "options.keys.shortcuts.notSet": "未设置",
  "options.keys.command.openPopup": "打开弹窗",
  "options.keys.command.fillFirst": "填充当前站点的登录，再按一次换下一个",
  "options.keys.command.openGenerator": "打开生成器",
  "options.keys.command.lockAll": "锁定全部密码库",
  "options.keys.appearance.title": "外观",
  "options.keys.theme.name": "主题",
  "options.keys.theme.system": "跟随系统",
  "options.keys.theme.light": "浅色",
  "options.keys.theme.dark": "深色",
  "options.keys.density.name": "列表密度",
  "options.keys.density.description":
    "紧凑时账号名和站点（Bitwarden 为条目名称）显示在同一行，一屏能放更多条目。",
  "options.keys.density.standard": "标准",
  "options.keys.density.compact": "紧凑",
  "options.keys.loginCountBadge.name": "工具栏图标显示登录数量",
  "options.keys.loginCountBadge.description":
    "在工具栏的 Keyward 图标上显示当前页面有几个可用的登录。",
  "options.keys.language.name": "语言",
  "options.keys.language.system": "跟随浏览器",
  "options.keys.language.zhCN": "简体中文",
  "options.keys.language.en": "English",
  "options.keys.file.title": "配置文件",
  "options.keys.export.name": "导出配置",
  "options.keys.export.description":
    "站点规则和填充选项，导出为 JSON 文件。不包含任何密码。",
  "options.keys.export.button": "导出",
  "options.keys.import.name": "导入配置",
  "options.keys.import.description": "导入会覆盖当前的站点规则和填充选项。",
  "options.keys.import.button": "选择文件",
  "options.keys.import.done": "已导入。",
  "options.keys.import.failed": "无法导入：文件不是 Keyward 导出的配置。",

  "options.passwordsSetup.title": "连接 Passwords",
  "options.passwordsSetup.setUp.description":
    "在终端里运行一次这条命令。不需要管理员密码，也不安装任何程序。",
  "options.passwordsSetup.copy": "复制命令",
  "options.passwordsSetup.copied": "已复制",
  "options.passwordsSetup.terminal":
    "打开终端：按 ⌘ 空格，输入“终端”后回车。把命令粘贴进去，再按回车。",
  "options.passwordsSetup.checking": "正在检查这台 Mac…",
  "options.passwordsSetup.otherExtension":
    "这台 Mac 是为另一份 Keyward 设置的，为这一份再运行一次命令即可。",
  "options.passwordsSetup.helperStopped":
    "Passwords 组件没有响应就退出了。它需要 macOS 14 或更新版本。",
  "options.passwordsSetup.checkAgain": "重新检测",
  "options.passwordsSetup.notMac": "Passwords 只能在 macOS 上使用。",
  "options.passwordsSetup.details": "命令会做什么",
  "options.passwordsSetup.detailsText":
    "它找到 macOS 自带的 Passwords 组件，把 keyward.passwords.json 写进这台 Mac 上受支持浏览器的 NativeMessagingHosts 文件夹。这个文件只允许本插件启动该组件。移除方法在设置的密码库页里。",
  "options.passwordsSetup.viewScript": "查看脚本",
  "options.passwordsSetup.connected":
    "Passwords 已打开。第一次使用时，Keyward 会请你输入 Mac 上显示的六位验证码。现在可以关闭这个页面了。",
  "options.passwordsSetup.link.connecting": "连接中…",
  "options.passwordsSetup.link.stopped": "未连接",
  "options.passwordsSetup.link.connected": "连接成功",

  "welcome.title": "欢迎使用 Keyward",
  "welcome.description":
    "连接 Passwords、Bitwarden，或者两个都连，就能在网页里填充密码和验证码。",
  "welcome.descriptionWithoutPasswords":
    "登录 Bitwarden，就能在网页里填充密码和验证码。",
  "welcome.connect": "连接",
  "welcome.signIn": "登录",
  "welcome.cancel": "取消",
  "welcome.connected": "已连接",
  "welcome.signedIn": "已登录",
  "welcome.apple.description":
    "使用这台 Mac 上 Passwords app 里保存的密码和验证码。",
  "welcome.apple.connected":
    "第一次使用时，Keyward 会请你输入 Mac 上显示的六位验证码。",
  "welcome.bitwarden.description": "登录 bitwarden.com 或自建服务器上的账号。",
  "welcome.pin.title": "把 Keyward 固定到工具栏",
  "welcome.pin.description":
    "点浏览器右上角的拼图图标，再点 Keyward 旁边的图钉。",
  "welcome.pin.done": "Keyward 的图标已在工具栏上，点一下就能打开。",
  "welcome.pin.pinned": "已固定",
  "welcome.open": "打开 Keyward",
  "welcome.tip": "在网站的登录页，点输入框里的 Keyward 图标也能填充。",
  "welcome.connectFirst": "先连接一个密码库。",

  "options.onboard.title": "登录 Bitwarden",
  "options.onboard.description": "登录后，这个账号用主密码就能解锁。",
  "options.onboard.backToSettings": "返回设置",
  "options.onboard.method.securityKey": "通行密钥或安全密钥",
  "options.onboard.method.securityKeyHint":
    "会打开服务器网页版的一个小窗口来使用它，完成后窗口自动关闭。",
  "options.onboard.method.authenticator": "验证器 App",
  "options.onboard.method.authenticatorHint": "输入验证器 App 里显示的验证码。",
  "options.onboard.method.email": "邮件",
  "options.onboard.method.emailHint": "验证码已发送到登录邮箱。",
  "options.onboard.method.recoveryCode": "恢复代码",
  "options.onboard.method.recoveryCodeHint":
    "输入开启两步验证时保存的恢复代码。",
  "options.onboard.method.newDevice": "新设备验证",
  "options.onboard.method.newDeviceHint":
    "服务器已向登录邮箱发送验证码，用来确认这台新设备。",
  "options.onboard.secondStep.method": "验证方式",
  "options.onboard.secondStep.code": "验证码",
  "options.onboard.secondStep.submit": "验证并登录",
  "options.onboard.secondStep.useSecurityKey": "使用通行密钥或安全密钥继续",
  "options.onboard.secondStep.startOver": "重新登录",
  "options.onboard.signIn.selfHosted": "自建服务器",
  "options.onboard.signIn.serverUrl": "服务器地址",
  "options.onboard.server.accessing": "正在访问：",
  "options.onboard.server.addSelfHosted": "添加自建服务器…",
  "options.onboard.server.label": "服务器：{host}",
  "options.onboard.server.dialogTitle": "自建服务器环境",
  "options.onboard.server.dialogDescription":
    "你的 Bitwarden 服务器地址，例如 https://vault.example.com。",
  "options.onboard.server.custom": "自定义环境",
  "options.onboard.server.customDescription":
    "仅当 API 或身份服务使用单独的地址时填写；留空则跟随服务器地址。",
  "options.onboard.server.api": "API 服务器地址",
  "options.onboard.server.identity": "身份服务器地址",
  "options.onboard.server.invalid": "这不是有效的网址。",
  "options.onboard.server.save": "保存",
  "options.onboard.server.cancel": "取消",
  "options.onboard.signIn.email": "邮箱",
  "options.onboard.signIn.masterPassword": "主密码",
  "options.onboard.signIn.submit": "登录",
  "options.onboard.signIn.busy": "正在登录…",
  "options.onboard.signIn.passkey": "使用通行密钥登录",
}
