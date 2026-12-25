import { useEffect, useState } from "react"
import { callBackground } from "@/background/api"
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
import { t } from "@/lib/i18n"
import type { HintPosition } from "@/lib/login-method"
import {
  CLIPBOARD_CLEAR_SECONDS,
  type ClipboardClearSeconds,
  loginHintPosition,
  rankSiteLogins,
  rememberLoginMethods,
  rememberRecentFills,
} from "@/lib/settings"
import { cn } from "@/lib/utils"
import { DefaultPassword } from "./default-password"
import {
  Card,
  ChoiceSelect,
  Option,
  PageHeader,
  Section,
  Segmented,
  SwitchOption,
} from "./parts"
import { SettingsTools } from "./settings-tools"
import { useDefaultPassword } from "./use-site-preview"
import { useConfiguredVaults } from "./use-vault-accounts"
import { DefaultVaultSources } from "./vault-menu"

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

function LoginPreferences({
  ranked,
  remembered,
}: {
  ranked: boolean
  remembered: boolean
}) {
  return (
    <>
      <SwitchOption
        name={t("popup.recent.rank")}
        checked={ranked}
        onCheckedChange={(next) =>
          void callBackground("options.rankLogins", { enabled: next }).catch(
            notifyError,
          )
        }
      />
      <SwitchOption
        name={t("popup.recent.remember")}
        switchRef={focusRecentPreference}
        checked={remembered}
        onCheckedChange={(next) =>
          void callBackground("options.rememberRecent", {
            enabled: next,
          }).catch(notifyError)
        }
      />
    </>
  )
}

function LoginMethodPreferences({
  enabled,
  position,
}: {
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
        checked={enabled}
        onCheckedChange={(value) =>
          void rememberLoginMethods.setValue(value).catch(notifyError)
        }
      />
      {enabled && (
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
                  position.startsWith("top") ? "-top-2" : "-bottom-2",
                  position.endsWith("left") ? "left-1.5" : "right-1.5",
                )}
              >
                {t("common.lastUsed")}
              </span>
            </span>
          }
        >
          <Segmented
            label={t("options.loginMethods.position")}
            value={position}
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
      )}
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

export function GeneralPage() {
  const [settings, update] = useSettings()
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
  return (
    <>
      <PageHeader title={t("options.general.title")} />
      <Section title={t("options.keys.appearance.title")}>
        <Card className="[&>div]:py-3">
          <Option name={t("options.keys.theme.name")}>
            <Segmented
              label={t("options.keys.theme.name")}
              value={settings.theme}
              options={[
                ["system", t("options.keys.theme.system")],
                ["light", t("options.keys.theme.light")],
                ["dark", t("options.keys.theme.dark")],
              ]}
              onChange={(theme) => update({ theme })}
            />
          </Option>
          <Option name={t("options.keys.density.name")}>
            <Segmented
              label={t("options.keys.density.name")}
              value={settings.density}
              options={[
                ["standard", t("options.keys.density.standard")],
                ["compact", t("options.keys.density.compact")],
              ]}
              onChange={(density) => update({ density })}
            />
          </Option>
          <Option name={t("options.keys.language.name")}>
            <Segmented
              label={t("options.keys.language.name")}
              value={settings.language}
              options={[
                ["system", t("options.keys.language.system")],
                ["zh-CN", t("options.keys.language.zhCN")],
                ["en", t("options.keys.language.en")],
              ]}
              onChange={(language) => update({ language })}
            />
          </Option>
          <SwitchOption
            name={t("options.keys.loginCountBadge.name")}
            checked={settings.loginCountBadge}
            onCheckedChange={(checked) => update({ loginCountBadge: checked })}
          />
        </Card>
      </Section>
      <Section title={t("options.general.websites")}>
        <Card className="[&>div]:py-3">
          <SwitchOption
            name={t("options.fill.enabled")}
            checked={settings.defaultEnabled}
            onCheckedChange={(defaultEnabled) => update({ defaultEnabled })}
          />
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
        </Card>
      </Section>
      <Section title={t("options.fill.autofill.title")}>
        <Card className="[&>div]:py-3">
          <Option name={t("options.fill.menuTrigger.name")}>
            <Segmented
              label={t("options.fill.menuTrigger.name")}
              value={settings.menuTrigger}
              options={[
                ["click", t("options.fill.menuTrigger.click")],
                ["focus", t("options.fill.menuTrigger.focus")],
                ["off", t("options.fill.menuTrigger.off")],
              ]}
              onChange={(menuTrigger) => update({ menuTrigger })}
            />
          </Option>
          <SwitchOption
            name={t("options.fill.crossSiteFrames.name")}
            description={t("options.fill.crossSiteFrames.description")}
            checked={settings.crossSiteFrames}
            onCheckedChange={(checked) => update({ crossSiteFrames: checked })}
          />
          <SwitchOption
            name={t("options.fill.takeOverPasskeys.name")}
            checked={settings.takeOverPasskeys}
            onCheckedChange={(checked) => update({ takeOverPasskeys: checked })}
          />
          <SwitchOption
            name={t("options.fill.httpAuth.name")}
            checked={settings.httpAuth}
            onCheckedChange={(checked) => update({ httpAuth: checked })}
          />
          <SwitchOption
            name={t("options.fill.autoSubmit.name")}
            description={t("options.fill.autoSubmit.description")}
            checked={settings.autoSubmit}
            onCheckedChange={(checked) => update({ autoSubmit: checked })}
          />
        </Card>
      </Section>
      <Section title={t("options.fill.save.title")}>
        <Card className="[&>div]:py-3">
          <SwitchOption
            name={t("options.fill.askSave.name")}
            checked={settings.askSave}
            onCheckedChange={(checked) => update({ askSave: checked })}
          />
          <SwitchOption
            name={t("options.fill.askUpdate.name")}
            checked={settings.askUpdate}
            onCheckedChange={(checked) => update({ askUpdate: checked })}
          />
          {vaults.length > 0 && (
            <Option name={t("options.vaults.saveTarget.name")}>
              <div
                ref={focusLegacySaveLocation}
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
        </Card>
      </Section>
      <Section title={t("options.fill.browser")}>
        <Card className="[&>div]:py-3">
          <LoginPreferences ranked={ranked} remembered={remembered} />
          <LoginMethodPreferences enabled={methods} position={position} />
          <SwitchOption
            name={t("options.fill.contextMenu.name")}
            checked={settings.contextMenu}
            onCheckedChange={(checked) => update({ contextMenu: checked })}
          />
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
        </Card>
      </Section>
      <SettingsTools />
    </>
  )
}
