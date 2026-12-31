import { useContext, useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { matchNames } from "@/components/keyward/match-names"
import { notifyError } from "@/components/keyward/notify"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import { useSavedValue } from "@/hooks/use-saved-value"
import { useSettings } from "@/hooks/use-settings"
import {
  type BrowserSavingControl,
  browserSavingControl,
} from "@/lib/browser-saving"
import { type MessageKey, t } from "@/lib/i18n"
import type { HintPosition } from "@/lib/login-method"
import {
  CLIPBOARD_CLEAR_SECONDS,
  type ClipboardClearSeconds,
  loginHintPosition,
  rankSiteLogins,
  rememberLoginMethods,
  rememberRecentFills,
  type Settings,
} from "@/lib/settings"
import {
  supportsPanelButton,
  supportsSidePanel,
  type ToolbarMode,
} from "@/lib/side-panel"
import { cn } from "@/lib/utils"
import { DefaultPassword } from "./default-password"
import { LogOptions } from "./log-options"
import { PageReady } from "./navigation"
import {
  DependentOptions,
  Option,
  OptionGroup,
  PageHeader,
  Segmented,
  SwitchOption,
} from "./parts"
import { SettingsTools } from "./settings-tools"
import { useDefaultPassword } from "./use-site-preview"
import { useConfiguredVaults } from "./use-vault-accounts"
import { DefaultVaultSources } from "./vault-menu"

/** Chrome persists the toolbar action per profile, independently of the service worker. */
function useToolbarAction() {
  const [action, setAction] = useState<ToolbarMode | null | undefined>()
  useEffect(() => {
    if (!supportsSidePanel()) {
      setAction(null)
      return
    }
    const read = async () => {
      try {
        const behavior = await browser.sidePanel.getPanelBehavior()
        setAction(behavior.openPanelOnActionClick ? "sidePanel" : "popup")
      } catch {
        setAction(null)
      }
    }
    void read()
    window.addEventListener("focus", read)
    return () => window.removeEventListener("focus", read)
  }, [])

  const change = (mode: ToolbarMode) => {
    void callBackground("options.toolbarMode", { mode }).then(
      () => setAction(mode),
      (error) => {
        setAction(null)
        notifyError(error)
      },
    )
  }
  return { action, change }
}

/** Who controls the browser's offer to save, read again when it may have changed. */
function useBrowserSavingControl(
  takeOver: boolean,
): BrowserSavingControl | null {
  const [control, setControl] = useState<BrowserSavingControl | null>(null)
  useEffect(() => {
    if (!takeOver) return
    let current = true
    const read = () => {
      void browserSavingControl()
        .catch(() => null)
        .then((value) => {
          if (current) setControl(value)
        })
    }
    read()
    browser.privacy?.services.passwordSavingEnabled.onChange.addListener(read)
    addEventListener("focus", read)
    return () => {
      current = false
      browser.privacy?.services.passwordSavingEnabled.onChange.removeListener(
        read,
      )
      removeEventListener("focus", read)
    }
  }, [takeOver])
  return control
}

function clearTimes(): (readonly [ClipboardClearSeconds | "never", string])[] {
  const labels: Record<ClipboardClearSeconds, string> = {
    30: t("options.duration.seconds", { count: 30 }),
    60: t("options.duration.oneMinute"),
    120: t("options.duration.minutes", { count: 2 }),
    300: t("options.duration.minutes", { count: 5 }),
  }
  return [
    ...CLIPBOARD_CLEAR_SECONDS.map(
      (seconds) => [seconds, labels[seconds]] as const,
    ),
    ["never", t("options.fill.clipboardClear.never")],
  ]
}

function focusLegacySaveLocation(element: HTMLDivElement | null) {
  if (location.hash === "#vaults?section=save")
    element?.querySelector("button")?.focus()
}

function focusRecentPreference(element: HTMLElement | null) {
  if (location.hash === "#general?section=recent") element?.focus()
}

function LoginMethodPreferences(props: {
  enabled: boolean
  position: HintPosition
}) {
  const [confirm, setConfirm] = useState(false)
  return (
    <>
      <SwitchOption
        name={t("options.loginMethods.title")}
        description={
          <>
            {t("options.loginMethods.detail")}{" "}
            <Button
              variant="link"
              size="xs"
              className="h-auto px-0 text-xs"
              onClick={() => setConfirm(true)}
            >
              {t("options.loginMethods.clear")}
            </Button>
          </>
        }
        checked={props.enabled}
        onCheckedChange={(value) =>
          rememberLoginMethods.setValue(value).catch(notifyError)
        }
      />
      <DependentOptions open={props.enabled}>
        <Option
          name={t("options.loginMethods.position")}
          description={
            <span
              aria-hidden="true"
              className="relative mt-3 mb-2 flex h-9 w-52 items-center justify-center rounded-lg border bg-muted/40 text-sm text-foreground"
            >
              {t("options.loginMethods.preview")}
              <span
                className={cn(
                  "absolute rounded-full border border-accent-border bg-accent px-1.5 text-[11px] leading-[15px] font-semibold whitespace-nowrap text-brand-ink",
                  props.position.startsWith("top") ? "-top-2" : "-bottom-2",
                  props.position.endsWith("left") ? "left-1.5" : "right-1.5",
                )}
              >
                {t("common.lastUsed")}
              </span>
            </span>
          }
        >
          <Segmented
            label={t("options.loginMethods.position")}
            value={props.position}
            options={[
              ["top-left", t("options.loginMethods.tl")],
              ["top-right", t("options.loginMethods.tr")],
              ["bottom-left", t("options.loginMethods.bl")],
              ["bottom-right", t("options.loginMethods.br")],
            ]}
            onChange={(next) =>
              void loginHintPosition.setValue(next).catch(notifyError)
            }
          />
        </Option>
      </DependentOptions>
      <ConfirmDialog
        open={confirm}
        title={t("options.loginMethods.confirm")}
        description={t("options.loginMethods.confirmDetail")}
        confirmLabel={t("options.loginMethods.clear")}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          void callBackground("options.clearLoginChoices", null).catch(
            notifyError,
          )
        }
      />
    </>
  )
}

type ToggleSetting = {
  [Key in keyof Settings]: Settings[Key] extends boolean ? Key : never
}[keyof Settings]

export function GeneralPage() {
  // A hidden destination cannot accept focus until the section is revealed.
  const pending = useContext(PageReady)
  const [settings, update] = useSettings()
  const toolbar = useToolbarAction()
  const { vaults, vaultNames, looked } = useConfiguredVaults(
    settings?.appleEnabled,
  )
  const control = useBrowserSavingControl(!!settings?.takeOverSaving)
  const methods = useSavedValue(rememberLoginMethods)
  const position = useSavedValue(loginHintPosition)
  const ranked = useSavedValue(rankSiteLogins)
  const remembered = useSavedValue(rememberRecentFills)
  const password = useDefaultPassword()
  // The page draws once all of it is known, so no row pushes the others down after the fact.
  if (
    toolbar.action === undefined ||
    methods === null ||
    !position ||
    !settings ||
    ranked === null ||
    remembered === null
  )
    return null
  if (!password || !looked) return null

  const target = settings.defaultSaveTarget
  const sources = settings.defaultVaults
  const toggle = (
    key: ToggleSetting,
    name: MessageKey,
    description?: MessageKey,
  ) => (
    <SwitchOption
      name={t(name)}
      description={description && t(description)}
      checked={settings[key]}
      onCheckedChange={(checked) => update({ [key]: checked })}
    />
  )

  const segmented = <
    K extends "theme" | "density" | "language" | "menuTrigger",
  >(
    key: K,
    name: MessageKey,
    options: readonly (readonly [Settings[K], string])[],
  ) => {
    const label = t(name)
    return (
      <Option name={label}>
        <Segmented
          label={label}
          value={settings[key]}
          options={options}
          onChange={(value) => update({ [key]: value })}
        />
      </Option>
    )
  }

  return (
    <>
      <PageHeader title={t("options.general.title")} />
      <OptionGroup title={t("options.keys.appearance.title")}>
        {segmented("theme", "options.keys.theme.name", [
          ["system", t("options.keys.theme.system")],
          ["light", t("options.keys.theme.light")],
          ["dark", t("options.keys.theme.dark")],
        ])}
        {segmented("density", "options.keys.density.name", [
          ["standard", t("options.keys.density.standard")],
          ["compact", t("options.keys.density.compact")],
        ])}
        {segmented("language", "options.keys.language.name", [
          ["system", t("options.keys.language.system")],
          ["zh-CN", t("options.keys.language.zhCN")],
          ["en", t("options.keys.language.en")],
        ])}
        {toolbar.action && (
          <Option name={t("options.keys.toolbar.name")}>
            <Segmented
              label={t("options.keys.toolbar.name")}
              value={toolbar.action}
              options={[
                ["popup", t("options.keys.toolbar.popup")],
                ["sidePanel", t("options.keys.toolbar.sidePanel")],
              ]}
              onChange={toolbar.change}
            />
          </Option>
        )}
        {supportsPanelButton() && (
          <DependentOptions open={toolbar.action === "sidePanel"}>
            {toggle("panelButtonEnabled", "options.keys.toolbar.panelButton")}
          </DependentOptions>
        )}
        {toggle("loginCountBadge", "options.keys.loginCountBadge.name")}
      </OptionGroup>
      <LogOptions />
      <OptionGroup title={t("options.general.websites")}>
        {toggle("defaultEnabled", "options.fill.enabled")}
        <DefaultPassword saved={password} />
        {(vaults.length > 0 || sources) && (
          <DefaultVaultSources
            vaults={vaults}
            vaultNames={vaultNames}
            sources={sources}
            update={update}
          />
        )}
        <Option
          name={t("options.sites.defaultMatch.name")}
          description={t("options.sites.defaultMatch.description")}
        >
          <ChoiceSelect
            names={matchNames()}
            value={settings.defaultMatch}
            onChange={(defaultMatch) => update({ defaultMatch })}
            label={t("options.sites.defaultMatch.name")}
          />
        </Option>
      </OptionGroup>
      <OptionGroup title={t("options.fill.autofill.title")}>
        {segmented("menuTrigger", "options.fill.menuTrigger.name", [
          ["click", t("options.fill.menuTrigger.click")],
          ["focus", t("options.fill.menuTrigger.focus")],
          ["off", t("options.fill.menuTrigger.off")],
        ])}
        {toggle(
          "crossSiteFrames",
          "options.fill.crossSiteFrames.name",
          "options.fill.crossSiteFrames.description",
        )}
        {toggle("takeOverPasskeys", "options.fill.takeOverPasskeys.name")}
        {toggle("httpAuth", "options.fill.httpAuth.name")}
        {toggle(
          "autoSubmit",
          "options.fill.autoSubmit.name",
          "options.fill.autoSubmit.description",
        )}
      </OptionGroup>
      <OptionGroup title={t("options.fill.save.title")}>
        {toggle("askSave", "options.fill.askSave.name")}
        {toggle("askUpdate", "options.fill.askUpdate.name")}
        {vaults.length > 0 && (
          <Option name={t("options.vaults.saveTarget.name")}>
            <div
              ref={pending ? undefined : focusLegacySaveLocation}
              className="min-w-0 max-w-full sm:max-w-72"
            >
              <VaultSelect
                vaults={vaults}
                value={target && vaultNames.has(target) ? target : ""}
                automaticLabel={t("options.sites.value.generalDefault")}
                onChange={(id) => update({ defaultSaveTarget: id || null })}
                label={t("options.vaults.saveTarget.name")}
                alignItemWithTrigger={false}
                wrapLabels
              />
            </div>
          </Option>
        )}
        <SwitchOption
          name={t("options.fill.takeOverSaving.name")}
          description={
            settings.takeOverSaving &&
            (control === "otherExtension" || control === "policy") && (
              <span className="block text-destructive">
                {control === "otherExtension"
                  ? t("options.fill.takeOverSaving.otherExtension")
                  : t("options.fill.takeOverSaving.policy")}
              </span>
            )
          }
          checked={settings.takeOverSaving}
          onCheckedChange={(checked) => update({ takeOverSaving: checked })}
        />
      </OptionGroup>
      <OptionGroup title={t("options.fill.browser")}>
        <SwitchOption
          name={t("popup.recent.rank")}
          checked={ranked}
          onCheckedChange={(enabled) =>
            callBackground("options.rankLogins", { enabled }).catch(notifyError)
          }
        />
        <SwitchOption
          name={t("popup.recent.remember")}
          switchRef={pending ? undefined : focusRecentPreference}
          checked={remembered}
          onCheckedChange={(enabled) =>
            callBackground("options.rememberRecent", { enabled }).catch(
              notifyError,
            )
          }
        />
        <LoginMethodPreferences enabled={methods} position={position} />
        {toggle("contextMenu", "options.fill.contextMenu.name")}
        <Option
          name={t("options.fill.clipboardClear.name")}
          description={t("options.fill.clipboardClear.description")}
        >
          <ChoiceSelect
            names={clearTimes()}
            value={settings.clipboardClearSeconds ?? "never"}
            onChange={(seconds) =>
              update({
                clipboardClearSeconds: seconds === "never" ? null : seconds,
              })
            }
            label={t("options.fill.clipboardClear.label")}
          />
        </Option>
      </OptionGroup>
      <SettingsTools />
    </>
  )
}
