import { Autocomplete } from "@base-ui/react/autocomplete"
import { type ReactElement, useState } from "react"
import type { PasswordsAccount } from "./passwords-accounts"

/**
 * A field of the sign-in form that drops down the accounts Passwords keeps for the chosen server
 * when it is clicked, as Keyward's menu does under a field of a web page. Choosing one signs in with
 * it. The list opens only while it has accounts: an open list hides the rest of the form from
 * assistive technology.
 */
export function AccountField({
  field,
  value,
  onValueChange,
  accounts,
  readOnly,
  onChoose,
}: {
  /** The input, without its value. */
  field: ReactElement
  value: string
  onValueChange: (value: string) => void
  /** The accounts to list, already narrowed to what the field holds where that applies. */
  accounts: readonly PasswordsAccount[]
  readOnly: boolean
  onChoose: (account: PasswordsAccount) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Autocomplete.Root
      items={accounts}
      itemToStringValue={(account) => account.email}
      mode="none"
      open={open && accounts.length > 0}
      onOpenChange={setOpen}
      value={value}
      onValueChange={(next, { reason }) => {
        const isTyped = reason === "input-change" || reason === "input-clear"
        if (isTyped) onValueChange(next)
      }}
      openOnInputClick
      readOnly={readOnly}
    >
      <Autocomplete.Input render={field} />
      <Autocomplete.Portal>
        <Autocomplete.Positioner sideOffset={6} className="isolate z-50">
          {/* The ring is drawn around the popup; the 2px leave it on the field's own border. */}
          <Autocomplete.Popup className="max-h-(--available-height) w-[calc(var(--anchor-width)-2px)] origin-(--transform-origin) overflow-y-auto rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <Autocomplete.List className="p-1 outline-hidden">
              {(account: PasswordsAccount) => (
                <Autocomplete.Item
                  key={account.loginId}
                  value={account}
                  onClick={() => onChoose(account)}
                  className="flex cursor-default items-center rounded-md px-1.5 py-1 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="truncate" title={account.email}>
                    {account.email}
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
