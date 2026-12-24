import { ChevronDownIcon } from "lucide-react"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { t } from "@/lib/i18n"
import {
  type CustomEndpoints,
  EU_SERVER,
  serverHost,
  tryNormalizeServerAddress,
} from "@/lib/providers/bitwarden/server"
import { cn } from "@/lib/utils"
import { useDialogOpening } from "./parts"

export type ServerChoice = "us" | "eu" | "selfHosted"

export interface SelfHostedServer {
  /** The server's address, normalized; empty until one is set up. */
  address: string
  endpoints: CustomEndpoints
}

/** The address a sign-in goes to for a choice; empty for bitwarden.com. */
function serverAddressOf(
  choice: ServerChoice,
  selfHosted: SelfHostedServer,
): string {
  if (choice === "us") return ""
  if (choice === "eu") return EU_SERVER
  return selfHosted.address
}

/** Where a sign-in goes. */
export interface SignInTarget {
  /** The server's address; empty for bitwarden.com. */
  server: string
  endpoints?: CustomEndpoints
}

/** Where a sign-in goes for a choice; null until the self-hosted server is set up. */
export function signInTarget(
  choice: ServerChoice,
  selfHosted: SelfHostedServer,
): SignInTarget | null {
  if (choice !== "selfHosted")
    return { server: serverAddressOf(choice, selfHosted) }
  if (!selfHosted.address) return null
  return { server: selfHosted.address, endpoints: selfHosted.endpoints }
}

/** The choice an address stands for. */
export function serverChoiceOf(address: string): ServerChoice {
  if (address === "") return "us"
  return address === EU_SERVER ? "eu" : "selfHosted"
}

/** The self-hosted servers to choose from: the known ones, and the one last set up. */
function selfHostedChoices(
  known: readonly SelfHostedServer[],
  selfHosted: SelfHostedServer,
): readonly SelfHostedServer[] {
  const isListed =
    !selfHosted.address ||
    known.some((server) => server.address === selfHosted.address)
  return isListed ? known : [...known, selfHosted]
}

/** Every server the picker offers, as where a sign-in goes. */
export function signInTargets(
  known: readonly SelfHostedServer[],
  selfHosted: SelfHostedServer,
): SignInTarget[] {
  return [
    { server: "" },
    { server: EU_SERVER },
    ...selfHostedChoices(known, selfHosted).map(({ address, endpoints }) => ({
      server: address,
      endpoints,
    })),
  ]
}

function selfHostedValue(server: SelfHostedServer): string {
  return `selfHosted:${server.address}`
}

/**
 * "Accessing: bitwarden.com", with a menu of Bitwarden's two cloud regions, the self-hosted servers
 * known so far, and an entry that sets up another one. Until a first one is known, setting one up
 * also stands beside the menu, which does not show by itself that there can be one.
 */
export function ServerPicker({
  disabled = false,
  choice,
  selfHosted,
  known,
  onChoose,
  onSelfHosted,
}: {
  disabled?: boolean
  choice: ServerChoice
  selfHosted: SelfHostedServer
  /** Self-hosted servers to offer, such as those of the signed-in accounts. */
  known: readonly SelfHostedServer[]
  onChoose: (choice: ServerChoice) => void
  /** A self-hosted server was chosen or set up; it becomes the choice. */
  onSelfHosted: (server: SelfHostedServer) => void
}) {
  const [editing, setEditing] = useState(false)
  const servers = selfHostedChoices(known, selfHosted)
  const host =
    choice === "selfHosted" && !selfHosted.address
      ? t("options.onboard.signIn.selfHosted")
      : serverHost(serverAddressOf(choice, selfHosted))

  return (
    // A full-width colon brings its own space.
    <div className="flex flex-wrap items-center justify-center gap-1 text-sm text-muted-foreground [&:lang(zh)]:gap-0">
      <span>{t("options.onboard.server.accessing")}</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          render={
            <Button
              variant="link"
              size="sm"
              className="h-auto max-w-56 px-0 text-sm"
            />
          }
          aria-label={t("options.onboard.server.label", { host })}
        >
          <span className="truncate">{host}</span>
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-auto min-w-40">
          <DropdownMenuRadioGroup
            value={
              choice === "selfHosted" ? selfHostedValue(selfHosted) : choice
            }
            onValueChange={(value) => {
              if (value === "us" || value === "eu") onChoose(value)
              const server = servers.find(
                (candidate) => selfHostedValue(candidate) === value,
              )
              if (server) onSelfHosted(server)
            }}
          >
            <DropdownMenuRadioItem value="us" closeOnClick>
              bitwarden.com
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="eu" closeOnClick>
              bitwarden.eu
            </DropdownMenuRadioItem>
            {servers.map((server) => (
              <DropdownMenuRadioItem
                key={server.address}
                value={selfHostedValue(server)}
                closeOnClick
              >
                <span className="max-w-64 truncate">
                  {serverHost(server.address)}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setEditing(true)}>
              {servers.length
                ? t("options.onboard.server.addSelfHosted")
                : t("options.onboard.signIn.selfHosted")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {servers.length === 0 && (
        <>
          <Separator
            orientation="vertical"
            className="mr-3 ml-1 h-3.5 self-center!"
          />
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto px-0 text-sm"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            {t("options.onboard.signIn.selfHosted")}
          </Button>
        </>
      )}
      <SelfHostedDialog
        open={editing}
        onClose={() => setEditing(false)}
        onSave={(server) => {
          setEditing(false)
          onSelfHosted(server)
        }}
      />
    </div>
  )
}

function SelfHostedDialog({
  open,
  onClose,
  onSave,
}: {
  open: boolean
  onClose: () => void
  onSave: (server: SelfHostedServer) => void
}) {
  const [address, setAddress] = useState("")
  const [api, setApi] = useState("")
  const [identity, setIdentity] = useState("")
  const [customOpen, setCustomOpen] = useState(false)
  // Each opening sets up a new server.
  useDialogOpening(open || null, () => {
    setAddress("")
    setApi("")
    setIdentity("")
    setCustomOpen(false)
  })

  const checked = {
    address: tryNormalizeServerAddress(address),
    api: tryNormalizeServerAddress(api),
    identity: tryNormalizeServerAddress(identity),
  }
  const valid =
    Boolean(checked.address) &&
    checked.api !== null &&
    checked.identity !== null

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            // React passes the submit on to the sign-in form this dialog is rendered in, which
            // would sign in with the fields as they are.
            event.stopPropagation()
            if (!valid || !checked.address) return
            const endpoints: CustomEndpoints = {}
            if (checked.api) endpoints.api = checked.api
            if (checked.identity) endpoints.identity = checked.identity
            onSave({ address: checked.address, endpoints })
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("options.onboard.server.dialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("options.onboard.server.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <AddressField
            label={t("options.onboard.signIn.serverUrl")}
            value={address}
            invalid={address.trim() !== "" && checked.address === null}
            onChange={setAddress}
            placeholder="https://vault.example.com"
            autoFocus
          />
          <Collapsible open={customOpen} onOpenChange={setCustomOpen}>
            <CollapsibleTrigger className="flex items-center gap-1 rounded-md text-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronDownIcon
                className={cn(
                  "size-4 transition-transform",
                  !customOpen && "-rotate-90",
                )}
              />
              {t("options.onboard.server.custom")}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="flex flex-col gap-4 pt-3">
                <p className="text-sm text-muted-foreground">
                  {t("options.onboard.server.customDescription")}
                </p>
                <AddressField
                  label={t("options.onboard.server.api")}
                  value={api}
                  invalid={checked.api === null}
                  onChange={setApi}
                  placeholder="https://api.example.com"
                />
                <AddressField
                  label={t("options.onboard.server.identity")}
                  value={identity}
                  invalid={checked.identity === null}
                  onChange={setIdentity}
                  placeholder="https://identity.example.com"
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("options.onboard.server.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("options.onboard.server.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function AddressField({
  label,
  value,
  invalid,
  onChange,
  placeholder,
  autoFocus = false,
}: {
  label: string
  value: string
  invalid: boolean
  onChange: (value: string) => void
  placeholder: string
  autoFocus?: boolean
}) {
  const id = useId()
  const invalidId = `${id}-invalid`
  return (
    <Field>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="url"
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-invalid={invalid}
        aria-describedby={invalid ? invalidId : undefined}
        autoFocus={autoFocus}
      />
      {invalid && (
        <span id={invalidId} className="text-xs text-destructive">
          {t("options.onboard.server.invalid")}
        </span>
      )}
    </Field>
  )
}
