import { controlBrowserSaving } from "@/lib/browser-saving"
import { diagnostics } from "@/lib/diagnostics"
import { errorCode } from "@/lib/error-code"
import type { LogSettingsApi } from "@/lib/log-settings"
import { RequestRouter } from "@/lib/messaging"
import {
  announceCodeChange,
  announceVaultLock,
  onVaultLock,
} from "@/lib/popup-session"
import { AppleProvider } from "@/lib/providers/apple/apple-provider"
import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import { loadVaultCrypto } from "@/lib/providers/bitwarden/sdk-loader"
import { getSettings, settingsItem } from "@/lib/settings"
import { supportsSidePanel } from "@/lib/side-panel"
import { announceChanges } from "./announcements"
import { type BackgroundApi, VAULTS_CHANGED_KEY } from "./api"
import { watchAutoLock } from "./auto-lock"
import { CLEAR_CLIPBOARD_ALARM, clearClipboard } from "./clipboard"
import { watchCodeSetup } from "./code-setup"
import { ActivityMonitor } from "./diagnostics"
import { fillFirst } from "./fill-shortcut"
import { forgetFill } from "./filled-logins"
import { createHandlers, createPortHandlers } from "./handlers"
import { HttpAuth } from "./http-auth"
import { retireLegacyForwarding, whenInstalled } from "./install"
import { refreshLockedPrompts } from "./locked-save"
import { LoginMenus } from "./login-menus"
import { watchOmnibox } from "./omnibox"
import { menuSessions, promptSessions } from "./overlays"
import { activeTab, sendToFrame } from "./page"
import { PasskeyPrompt } from "./passkey-prompt"
import { endChange } from "./password-change"
import { watchPopupSession } from "./popup-session"
import { openPopup } from "./popup-window"
import { Providers } from "./providers"
import { forgetRecentVault } from "./recent-fills"
import { forgetGenerated } from "./recent-generated"
import { forgetUsername } from "./recent-usernames"
import { expireRegistration, forgetRegistration } from "./registration-draft"
import { onSubmitted } from "./save-prompt"
import { ScriptRequests } from "./script-requests"
import { watchPauses } from "./site-pause"
import { pins } from "./site-pins"
import { protectLocalStorage, refreshFrames } from "./storage-access"
import { SubmissionGate } from "./submission-gate"
import { watchToolbar } from "./toolbar"
import { configureToolbar, watchPanelButton } from "./toolbar-mode"

/** The longest time without input that Chrome can wait for before it reports the user idle. */
const MAX_IDLE_SECONDS = 4 * 60 * 60

async function lockWhenSystemLocks(providers: Providers): Promise<void> {
  if ((await getSettings()).lockOnSystemLock)
    await Promise.all(providers.idleLocks.map((sessions) => sessions.lockAll()))
}

async function runCommand(
  command: string,
  providers: Providers,
): Promise<void> {
  switch (command) {
    case "fill-first": {
      // With nothing to fill, the popup shows why: vaults to unlock or pair, or no login for the site.
      if ((await fillFirst(providers)) === "noLogin")
        await openPopup({ name: "main" })
      return
    }
    case "search-vaults":
      return openPopup({ name: "main", fresh: true, focusSearch: true })
    case "open-generator":
      await openPopup({ name: "generator" })
      return
    case "lock-all":
      await providers.lockAll()
      return
    case "focus-save-prompt": {
      // The save prompt shows only in the top frame, whose content script ignores this without one.
      const tab = await activeTab()
      if (tab?.id !== undefined)
        await sendToFrame(tab.id, 0, { type: "prompt.focus" })
      return
    }
  }
}

/** Wires the providers to messages, alarms and commands. Listeners are registered synchronously. */
export function startBackground(): void {
  protectLocalStorage()
  if (supportsSidePanel()) {
    watchPanelButton()
    void configureToolbar().catch(() => {})
  }
  // Only mark cleanup complete after all stores succeeded. A later start retries failures.
  void retireLegacyForwarding().catch(() => {})
  watchPopupSession()
  onVaultLock((id) => void forgetRecentVault(id))
  const apple = new AppleProvider()
  const bitwarden = new BitwardenProvider(loadVaultCrypto)
  const providers = new Providers([apple, bitwarden])

  const httpAuth = new HttpAuth(
    providers,
    () => openPopup({ name: "httpAuth" }),
    (tabId, page, login) => onSubmitted(providers, tabId, 0, login, page),
  )
  const passkeyPrompt = new PasskeyPrompt(providers, () =>
    openPopup({ name: "passkey" }),
  )
  const submissionGate = new SubmissionGate(
    (tabId, frameId, submitted, page, trace) =>
      onSubmitted(providers, tabId, frameId, submitted, page, trace),
    () => scriptRequests.watch(),
  )
  const scriptRequests = new ScriptRequests({
    onBeforeRequest: (details) => {
      submissionGate.onBeforeRequest(details)
      return undefined
    },
    onCompleted: (details) => submissionGate.onCompleted(details),
    onErrorOccurred: (details) => submissionGate.onErrorOccurred(details),
  })
  const activity = new ActivityMonitor(diagnostics)
  new RequestRouter<BackgroundApi & LogSettingsApi>(
    {
      ...createHandlers(
        providers,
        { apple, bitwarden },
        httpAuth,
        submissionGate,
        passkeyPrompt,
      ),
      ...activity.handlers,
    },
    errorCode,
    activity.middleware,
  ).listen(
    createPortHandlers({
      helper: apple.helper,
      httpAuth,
      passkeyPrompt,
      activity,
    }),
  )
  // Only documents: `ScriptRequests` watches the far more frequent requests of scripts on demand.
  const submissionFilter: Browser.webRequest.RequestFilter = {
    urls: ["http://*/*", "https://*/*"],
    types: ["main_frame", "sub_frame"],
  }
  browser.webRequest.onBeforeRequest.addListener((details) => {
    submissionGate.onBeforeRequest(details)
    return undefined
  }, submissionFilter)
  browser.webRequest.onBeforeRedirect.addListener((details) => {
    submissionGate.onBeforeRedirect(details)
  }, submissionFilter)
  browser.webRequest.onCompleted.addListener((details) => {
    submissionGate.onCompleted(details)
    httpAuth.completed(details)
  }, submissionFilter)
  browser.webRequest.onErrorOccurred.addListener((details) => {
    submissionGate.onErrorOccurred(details)
    httpAuth.failed(details.requestId)
  }, submissionFilter)
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    submissionGate.onTabUpdated(tabId, changeInfo.status)
  })
  // Only pages the user opens are answered: a request a page makes by itself would release a
  // login without the user seeing where it goes.
  browser.webRequest.onAuthRequired.addListener(
    (details, answer) => {
      void httpAuth.respond(details).then(answer, () => answer?.({}))
    },
    { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] },
    ["asyncBlocking"],
  )
  const loginMenus = new LoginMenus(providers)
  const refreshToolbar = watchToolbar(providers, (vaults, tab) =>
    loginMenus.show(vaults, tab),
  )
  watchPauses(refreshToolbar)
  pins.watch(() => refreshToolbar())
  watchCodeSetup((view) => void openPopup(view).catch(() => {}))

  const announce = announceChanges(
    () => void browser.storage.local.set({ [VAULTS_CHANGED_KEY]: Date.now() }),
    // Every frame of every tab answers with a request of its own and the toolbar reads the page's
    // logins, so neither may come before the lists of the popup that opened a vault.
    () => {
      refreshToolbar()
      void refreshFrames().catch(() => {})
      // A login added on another device may only come with the sync after an unlock.
      void refreshLockedPrompts(providers).catch(() => {})
    },
  )
  let appleReady = false
  apple.helper.onChange((state, reason) => {
    if (diagnostics.enabled) {
      const fields = {
        phase: state.phase,
        problem: state.problem,
        hasError: !!state.error,
      }
      diagnostics.log("apple.phase", fields)
    }
    const paired = state.phase === "paired"
    if ((appleReady && !paired) || reason === "pairingLocked")
      void announceVaultLock(APPLE_VAULT_ID).catch(() => {})
    if (paired === appleReady) return
    appleReady = paired
    announce()
  })
  bitwarden.onChange((lockedVaultId) => {
    if (lockedVaultId && diagnostics.enabled) diagnostics.log("vault.locked")
    if (lockedVaultId) void announceVaultLock(lockedVaultId).catch(() => {})
    announce()
  })
  // A Passwords code added or removed changes which code fields get the icon.
  apple.helper.onCodesChanged(() => {
    announce()
    void announceCodeChange().catch(() => {})
  })

  void getSettings().then((settings) => {
    void apple.helper.setEnabled(settings.appleEnabled)
    void controlBrowserSaving(settings.takeOverSaving).catch(() => {})
  })
  settingsItem.watch((next, previous) => {
    if (next?.appleEnabled !== previous?.appleEnabled)
      void apple.helper.setEnabled(Boolean(next?.appleEnabled))
    if (next?.takeOverSaving !== previous?.takeOverSaving)
      void controlBrowserSaving(next?.takeOverSaving ?? true).catch(() => {})
    // Turning a provider on or off and site rules change what the badge counts.
    refreshToolbar()
  })

  // Chrome reports a locked screen whatever the interval. The other states are not used, and each
  // would start the worker, by default at every pause of a minute and again at its end.
  browser.idle.setDetectionInterval(MAX_IDLE_SECONDS)
  browser.idle.onStateChanged.addListener((state) => {
    if (state === "locked") void lockWhenSystemLocks(providers).catch(() => {})
  })
  watchOmnibox(providers)

  void watchAutoLock(providers.idleLocks)
  browser.alarms.onAlarm.addListener((alarm) => {
    void expireRegistration(alarm.name)?.catch(() => {})
    if (alarm.name === CLEAR_CLIPBOARD_ALARM)
      void clearClipboard(alarm.scheduledTime).catch(() => {})
  })

  browser.commands.onCommand.addListener((command) => {
    void runCommand(command, providers).catch(() => {})
  })

  browser.runtime.onInstalled.addListener(({ reason }) => {
    void whenInstalled(reason, () => apple.helper.checkSetup())
  })

  browser.tabs.onRemoved.addListener((tabId) => {
    submissionGate.cancel(tabId)
    void forgetFill(tabId)
    void forgetUsername(tabId)
    void forgetGenerated(tabId)
    void forgetRegistration(tabId)
    void endChange(tabId)
    void promptSessions.remove(tabId)
    void menuSessions.remove(tabId)
  })
}
