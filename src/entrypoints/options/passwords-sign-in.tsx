import { ChevronDownIcon, LoaderCircleIcon } from "lucide-react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { Button } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import { accountLabel, type PasswordsAccount } from "./passwords-accounts"

/**
 * Signs in with an account that Passwords keeps for the server: with the only one at once, with one
 * of several from a list. While Passwords lists none until it is paired, the button pairs it
 * first, since only then does it show whether it keeps one. Nothing shows while Passwords keeps
 * none or is not to be used. Passwords asks for Touch ID first and does not report a prompt the
 * user dismissed, so the button stays active and asks again.
 */
export function PasswordsSignIn(props: {
  accounts: readonly PasswordsAccount[]
  /** Whether Passwords lists the server's accounts only once the user pairs it. */
  awaitsPairing: boolean
  disabled: boolean
  /** Whether a sign-in with Passwords runs, from this button or from the list of a field. */
  waiting: boolean
  /** Whether the list of several accounts is open; the form opens it after a pairing. */
  listOpen: boolean
  onListOpenChange: (open: boolean) => void
  onChoose: (account: PasswordsAccount) => void
  onPair: () => void
}) {
  const { onChoose, onPair } = props
  const [first, ...others] = props.accounts
  if (!first && !props.awaitsPairing) return null

  const label = (
    <>
      {props.waiting ? (
        <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
      ) : (
        <BrandIcon kind="apple" />
      )}
      {t("options.onboard.signIn.passwords")}
    </>
  )

  if (!others.length)
    return (
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={props.disabled}
        aria-busy={props.waiting || undefined}
        title={first?.email}
        onClick={() => (first ? onChoose(first) : onPair())}
      >
        {label}
      </Button>
    )
  return (
    <Menu.Root open={props.listOpen} onOpenChange={props.onListOpenChange}>
      <Menu.Trigger
        disabled={props.disabled}
        aria-busy={props.waiting || undefined}
        render={<Button type="button" variant="outline" className="w-full" />}
      >
        {label}
        <ChevronDownIcon className="text-muted-foreground" />
      </Menu.Trigger>
      <Menu.Content className="w-[calc(var(--anchor-width)-2px)]">
        {props.accounts.map((account) => (
          <Menu.Item key={account.loginId} onClick={() => onChoose(account)}>
            <span className="truncate" title={accountLabel(account)}>
              {accountLabel(account)}
            </span>
          </Menu.Item>
        ))}
      </Menu.Content>
    </Menu.Root>
  )
}
