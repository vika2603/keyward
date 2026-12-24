import { ChevronDownIcon, LoaderCircleIcon } from "lucide-react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import type { PasswordsAccount } from "./passwords-accounts"

/**
 * Signs in with an account that Passwords keeps for the server: with the only one at once, with one
 * of several from a menu, and nothing shows while it keeps none. Passwords asks for Touch ID first
 * and does not report a prompt the user dismissed, so the button stays active and asks again.
 */
export function PasswordsSignIn({
  accounts,
  disabled,
  waiting,
  onChoose,
}: {
  accounts: readonly PasswordsAccount[]
  disabled: boolean
  /** Whether a sign-in with Passwords runs, from this button or from the list of a field. */
  waiting: boolean
  onChoose: (account: PasswordsAccount) => void
}) {
  const [first, ...others] = accounts
  if (!first) return null

  const label = (
    <>
      {waiting ? (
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
        disabled={disabled}
        aria-busy={waiting || undefined}
        title={first.email}
        onClick={() => onChoose(first)}
      >
        {label}
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-busy={waiting || undefined}
        render={<Button type="button" variant="outline" className="w-full" />}
      >
        {label}
        <ChevronDownIcon className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[calc(var(--anchor-width)-2px)]">
        {accounts.map((account) => (
          <DropdownMenuItem
            key={account.loginId}
            onClick={() => onChoose(account)}
          >
            <span className="truncate" title={account.email}>
              {account.email}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
