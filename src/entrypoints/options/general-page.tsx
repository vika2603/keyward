import { ChevronDownIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { configuredVaults } from "@/components/keyward/configured-vaults"
import { matchNames } from "@/components/keyward/match-names"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useSettings } from "@/hooks/use-settings"
import {
  type BrowserSavingControl,
  browserSavingControl,
} from "@/lib/browser-saving"
import { t } from "@/lib/i18n"
import {
  CLIPBOARD_CLEAR_SECONDS,
  type ClipboardClearSeconds,
} from "@/lib/settings"
import { VaultMenuItems } from "./behavior-editor"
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
import { vaultListName } from "./site-rule-names"
import { useVaultAccounts } from "./use-vault-accounts"

/** Who controls the browser's offer to save, read again when it may have changed. */
function useBrowserSavingControl(
  takeOver: boolean | undefined,
): BrowserSavingControl | null {
  const [control, setControl] = useState<BrowserSavingControl | null>(null)
  useEffect(() => {
    if (takeOver === undefined) return
    const read = () =>
      void browserSavingControl().then(setControl, () => setControl(null))
    read()
    browser.privacy?.services.passwordSavingEnabled.onChange.addListener(read)
    addEventListener("focus", read)
    return () => {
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

export function GeneralPage() {
  const [settings, update] = useSettings()
  const { accounts } = useVaultAccounts()
  const control = useBrowserSavingControl(settings?.takeOverSaving)
  if (!settings) return null

  const vaults = configuredVaults(settings, accounts)
  const vaultNames = new Map(vaults.map((vault) => [vault.id, vault.label]))
  const target = settings.defaultSaveTarget
  const sources = settings.defaultVaults
  const allVaults = t("options.sites.value.allVaults")
  const sourceName = sources ? vaultListName(sources, vaultNames) : allVaults

  return (
    <>
      <PageHeader title={t("options.general.title")} />
      <Card className="[&>div]:py-3">
        <SwitchOption
          name={t("options.fill.enabled")}
          checked={settings.defaultEnabled}
          onCheckedChange={(defaultEnabled) => update({ defaultEnabled })}
        />
        <DefaultPassword />
      </Card>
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
        </Card>
      </Section>
      <Section title={t("options.sites.group.logins")}>
        <Card className="[&>div]:py-3">
          {(vaults.length > 0 || sources) && (
            <Option name={t("options.fill.sources")}>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      className="max-w-full sm:max-w-72"
                    />
                  }
                  aria-label={`${t("options.fill.sources")}: ${sourceName}`}
                  title={sourceName}
                >
                  <span className="truncate">{sourceName}</span>
                  <ChevronDownIcon className="text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-44">
                  <DropdownMenuCheckboxItem
                    checked={!sources}
                    closeOnClick
                    onCheckedChange={() => update({ defaultVaults: null })}
                  >
                    {allVaults}
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  <VaultMenuItems
                    setting="vaults"
                    vaults={vaults}
                    vaultNames={vaultNames}
                    ids={sources ?? []}
                    onChange={(ids) =>
                      update({ defaultVaults: ids.length ? ids : null })
                    }
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            </Option>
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
      <Section title={t("options.fill.browser")}>
        <Card className="[&>div]:py-3">
          <SwitchOption
            name={t("options.fill.contextMenu.name")}
            checked={settings.contextMenu}
            onCheckedChange={(checked) => update({ contextMenu: checked })}
          />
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
    </>
  )
}
