import { Autocomplete } from "@base-ui/react/autocomplete"
import { type ReactElement, useState } from "react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { accountLabel, type PasswordsAccount } from "./passwords-accounts"

/**
 * A field of the sign-in form that drops down the accounts Passwords keeps for the chosen server
 * when it is clicked, as Keyward's menu does under a field of a web page. Choosing one signs in with
 * it. The list opens only while it has accounts: an open list hides the rest of the form from
 * assistive technology.
 */
export function AccountField(props: {
  /** The input, without its value. */
  field: ReactElement
  value: string
  onValueChange: (value: string) => void
  /** The accounts to list, already narrowed to what the field holds where that applies. */
  accounts: readonly PasswordsAccount[]
  readOnly: boolean
  onChoose: (account: PasswordsAccount) => void
}) {
  const { onValueChange, onChoose } = props
  const [open, setOpen] = useState(false)
  return (
    <Autocomplete.Root
      items={props.accounts}
      itemToStringValue={(account) => account.email}
      mode="none"
      open={open && props.accounts.length > 0}
      onOpenChange={setOpen}
      value={props.value}
      onValueChange={(next, { reason }) => {
        const isTyped = reason === "input-change" || reason === "input-clear"
        if (isTyped) onValueChange(next)
      }}
      openOnInputClick
      readOnly={props.readOnly}
    >
      <Autocomplete.Input render={props.field} />
      <Autocomplete.Portal>
        <Autocomplete.Positioner sideOffset={4} className="isolate z-50">
          {/* The dark theme's controls are lighter than the list over them, so its shadow is darkened to show. */}
          <Autocomplete.Popup className="max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg border border-border/80 bg-popover text-popover-foreground shadow-md duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 dark:shadow-lg dark:shadow-black/50">
            {/* The icons start where the field's own text does. Rows this tall and this far apart end the list between the form's buttons, not on their edges. */}
            <Autocomplete.List className="flex flex-col gap-1 p-1 outline-hidden">
              {(account: PasswordsAccount) => (
                <Autocomplete.Item
                  key={account.loginId}
                  value={account}
                  onClick={() => onChoose(account)}
                  className="flex min-h-10 cursor-default items-center gap-2 rounded-md px-1.5 outline-hidden select-none data-highlighted:bg-accent"
                >
                  <BrandIcon kind="bitwarden" className="size-5" />
                  <span
                    className="truncate text-sm font-medium"
                    title={accountLabel(account)}
                  >
                    {accountLabel(account)}
                  </span>
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  )
}
