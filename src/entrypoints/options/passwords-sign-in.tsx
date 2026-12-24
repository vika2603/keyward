import { ChevronDownIcon, LoaderCircleIcon } from "lucide-react"
import { useState } from "react"
import type { BackgroundApi } from "@/background/api"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { useReplaceableRequest } from "@/components/keyward/replaceable-request"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"

/** An account that Passwords keeps for the server's web vault. */
export type PasswordsAccount =
  BackgroundApi["bitwarden.passwordsLogins"]["result"][number]

/**
 * Signs in with an account that Passwords keeps for the server: with the only one at once, with one
 * of several from a menu, and nothing shows while it keeps none. Passwords asks for Touch ID first
 * and does not report a prompt the user dismissed, so the button stays active and asks again.
 */
export function PasswordsSignIn({
  accounts,
  disabled,
  onChoose,
}: {
  accounts: readonly PasswordsAccount[]
  disabled: boolean
  /** Signs in with the account and tells the user of a failure itself. */
  onChoose: (account: PasswordsAccount) => Promise<void>
}) {
  const requests = useReplaceableRequest()
  const [waiting, setWaiting] = useState(false)
  const [first, ...others] = accounts
  if (!first) return null

  const choose = async (account: PasswordsAccount) => {
    const request = requests.begin()
    if (request === null) return
    setWaiting(true)
    await onChoose(account)
    if (requests.end(request)) setWaiting(false)
  }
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
        onClick={() => void choose(first)}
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
      <DropdownMenuContent>
        {accounts.map((account) => (
          <DropdownMenuItem
            key={account.loginId}
            onClick={() => void choose(account)}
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
