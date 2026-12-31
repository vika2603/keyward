import { ContextMenu } from "@base-ui/react/context-menu"
import { Tooltip } from "@base-ui/react/tooltip"
import type { LucideIcon } from "lucide-react"
import * as Icons from "lucide-react"
import { type ReactNode, useCallback, useContext, useState } from "react"
import { callBackground, type VaultView } from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { loadFailureMessage } from "@/components/keyward/errors"
import { notify, notifyError } from "@/components/keyward/notify"
import { ViewHeader } from "@/components/keyward/view-header"
import { ToolButton } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { useSavedValue } from "@/hooks/use-saved-value"
import { secretCopied } from "@/lib/clipboard-state"
import { t } from "@/lib/i18n"
import { rememberLoginMethods } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { useOpenOptions } from "../header"
import { usePopOut } from "../pop-out"
import { closePanel } from "../surface"
import { OpenPasswordsContext } from "./entry-actions"
import { LockVaultButton } from "./lock-vault"
import { LoginHintDialog } from "./login-hint-dialog"

type MenuActions = {
  account?: VaultView
  onLocked: () => void
  onRecent: () => void
  host?: string
  siteUrl?: string
}

type HeaderAction = {
  label: string
  Icon: LucideIcon
  onClick: () => void
  title?: string
}

function menuItem({ label, Icon, onClick, title }: HeaderAction) {
  return (
    <Menu.Item key={label} title={title} onClick={onClick}>
      <Icon />
      {label}
    </Menu.Item>
  )
}

function HeaderButton({ label, Icon, onClick }: HeaderAction) {
  return (
    <ToolButton
      className="text-muted-foreground hover:text-foreground"
      actionLabel={label}
      onClick={onClick}
    >
      <Icon />
    </ToolButton>
  )
}

function MainMenu(props: MenuActions & { ready: readonly VaultView[] }) {
  const { siteUrl, account, host } = props
  const [origin, setOrigin] = useState("")
  const close = useCallback(() => setOrigin(""), [])
  const rememberMethods = useSavedValue(rememberLoginMethods)
  const copied = useSavedValue(secretCopied)
  const openOptions = useOpenOptions()
  const popOut = usePopOut()
  const openPasswords = useContext(OpenPasswordsContext)
  const vault: HeaderAction[] = []
  const extra: HeaderAction[] = []
  if (props.ready.length) {
    vault.push({
      Icon: Icons.History,
      label: t("popup.recent.title"),
      onClick: props.onRecent,
    })
    if (host)
      vault.push({
        Icon: Icons.Globe,
        label: t("popup.main.siteRules"),
        title: t("options.sites.forHost", { host }),
        onClick: () => openOptions(`sites?host=${encodeURIComponent(host)}`),
      })
  }
  const lock = account?.status === "ready" && props.ready.length > 1
  if (rememberMethods && siteUrl)
    extra.push({
      Icon: Icons.LogIn,
      label: t("popup.method.title"),
      onClick: () => setOrigin(new URL(siteUrl).origin),
    })
  if (copied)
    extra.push({
      Icon: Icons.ClipboardX,
      label: t("assist.clear"),
      onClick: () =>
        void callBackground("popup.clearClipboard", null).then(
          () => notify(t("assist.cleared"), "success"),
          notifyError,
        ),
    })
  if (popOut)
    extra.push({
      Icon: Icons.AppWindow,
      label: t("popup.popOut"),
      onClick: popOut,
    })
  if (props.ready.some((item) => item.kind === "apple"))
    extra.push({
      Icon: Icons.ExternalLink,
      label: t("popup.main.openPasswordsApp"),
      onClick: () => void openPasswords().catch(notifyError),
    })
  if (closePanel)
    extra.push({
      Icon: Icons.PanelRightClose,
      label: t("popup.main.closePanel"),
      onClick: () => void closePanel?.().catch(notifyError),
    })
  const count = vault.length + extra.length + Number(lock)
  const single = count === 1 ? (vault[0] ?? extra[0]) : undefined
  const label = t("popup.main.menu")
  return (
    <>
      <HeaderButton
        label={t("popup.settings")}
        Icon={Icons.Settings}
        onClick={() => openOptions()}
      />
      {single && <HeaderButton key={single.label} {...single} />}
      {count > 1 && (
        <Menu.Root>
          <Menu.Trigger
            aria-label={label}
            title={label}
            render={
              <ToolButton className="text-muted-foreground hover:text-foreground" />
            }
          >
            <Icons.Ellipsis />
          </Menu.Trigger>
          <Menu.Content
            align="end"
            className="w-auto min-w-40 max-w-[min(20rem,var(--available-width))] [&_[role=menuitem]]:min-h-8 [&_[role=menuitem]]:gap-2 [&_[role=menuitem]]:px-2 [&_svg]:text-muted-foreground"
          >
            {vault.map(menuItem)}
            {lock && (
              <LockVaultButton menu vault={account} onLocked={props.onLocked} />
            )}
            {vault.length > 0 && extra.length > 0 && (
              <Menu.Separator className="mx-2" />
            )}
            {extra.map(menuItem)}
          </Menu.Content>
        </Menu.Root>
      )}
      {rememberMethods && origin && (
        <LoginHintDialog origin={origin} close={close} />
      )}
    </>
  )
}

function LockAction(props: {
  ready: readonly VaultView[]
  onLockAll: () => void
  onLocked: () => void
}) {
  if (!props.ready.length) return null
  const button = (
    <ToolButton
      className="text-muted-foreground hover:text-foreground"
      aria-label={t("popup.main.lockAll")}
      title={t(
        props.ready.length > 1 ? "popup.main.lockHint" : "popup.main.lockAll",
      )}
      onClick={props.onLockAll}
    >
      <Icons.Lock />
    </ToolButton>
  )
  if (props.ready.length === 1) return button
  // A vault without matches has no group header on This site.
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={button} />
      <Menu.Content className="w-auto min-w-44 max-w-80">
        {props.ready.map((vault) => (
          <LockVaultButton
            menu
            key={vault.id}
            vault={vault}
            onLocked={props.onLocked}
          />
        ))}
      </Menu.Content>
    </ContextMenu.Root>
  )
}

/** Use the sync button itself for recovery so a failure never displaces the list. */
function SyncAction(props: {
  ready: readonly VaultView[]
  enabled: boolean
  syncing: boolean
  synced: boolean
  onSync: () => void
}) {
  const { syncing } = props
  const failures = props.ready.filter(
    (vault) => vault.kind === "bitwarden" && vault.syncError,
  )
  const failed = failures.length > 0 && !syncing
  const label = failed ? t("popup.main.retrySync") : t("popup.main.sync")
  let icon = <Icons.RefreshCw className={cn(syncing && "animate-spin")} />
  if (failed) icon = <Icons.CloudAlert />
  else if (props.synced) icon = <Icons.Check className="text-success" />
  return (
    <Tooltip.Root disabled={!failed}>
      <Tooltip.Trigger
        delay={150}
        render={
          <ToolButton
            className={cn(
              "text-muted-foreground hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
              failed &&
                "bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200",
            )}
            aria-label={label}
            title={failed ? undefined : label}
            disabled={!props.enabled || syncing}
            focusableWhenDisabled={syncing}
            aria-busy={syncing || undefined}
            onClick={props.onSync}
          />
        }
      >
        {icon}
      </Tooltip.Trigger>
      {failed && (
        <Tooltip.Portal>
          <Tooltip.Positioner
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={12}
            className="z-50"
          >
            <Tooltip.Popup
              role="tooltip"
              className="grid max-w-[min(20rem,var(--available-width))] gap-2 rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md [overflow-wrap:anywhere]"
            >
              <strong className="font-medium">{label}</strong>
              {failures.map((vault) => (
                <div key={vault.id}>
                  <div>{vaultLabel(vault)}</div>
                  <div className="text-muted-foreground">
                    {vault.syncError === "bitwarden.api"
                      ? t("error.bitwarden.apiWithoutMessage")
                      : loadFailureMessage(vault.syncError)}
                    {vault.syncVersion && <> {t("popup.main.cached")}</>}
                  </div>
                </div>
              ))}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  )
}

/** Vault controls stay in the header while the item list scrolls. */
export function MainHeader({
  pending,
  tabs,
  search,
  syncEnabled,
  syncing,
  synced,
  vaults,
  onLocked,
  onSync,
  onLockAll,
  ...actions
}: MenuActions & {
  pending: boolean
  tabs?: ReactNode
  search?: ReactNode
  syncEnabled: boolean
  syncing: boolean
  synced: boolean
  vaults: readonly VaultView[]
  onSync: () => void
  onLockAll: () => void
}) {
  const ready = vaults.filter((vault) => vault.status === "ready")
  return (
    <ViewHeader
      icon={
        !pending &&
        !search && <Icons.Globe className="size-5 text-muted-foreground" />
      }
      title={pending ? undefined : t("options.vaults.title")}
      tabs={tabs}
      search={search}
    >
      {ready.length > 0 &&
        vaults.some((vault) => vault.kind === "bitwarden") && (
          <SyncAction
            ready={ready}
            enabled={syncEnabled}
            synced={synced}
            syncing={syncing}
            onSync={onSync}
          />
        )}
      <LockAction ready={ready} onLockAll={onLockAll} onLocked={onLocked} />
      <MainMenu ready={ready} onLocked={onLocked} {...actions} />
    </ViewHeader>
  )
}
