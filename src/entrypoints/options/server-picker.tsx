import { ChevronDownIcon } from "lucide-react"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import * as Collapsible from "@/components/ui/collapsible"
import * as Dialog from "@/components/ui/dialog"
import * as Menu from "@/components/ui/dropdown-menu"
import { Field, Label } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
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
 * "Server: bitwarden.com", with a menu of Bitwarden's two cloud regions, the self-hosted servers
 * known so far, and an entry that sets up another one. Until a first one is known, setting one up
 * also stands beside the menu, which does not show by itself that there can be one.
 */
export function ServerPicker(props: {
  disabled?: boolean
  choice: ServerChoice
  selfHosted: SelfHostedServer
  /** Self-hosted servers to offer, such as those of the signed-in accounts. */
  known: readonly SelfHostedServer[]
  onChoose: (choice: ServerChoice) => void
  /** A self-hosted server was chosen or set up; it becomes the choice. */
  onSelfHosted: (server: SelfHostedServer) => void
}) {
  const { disabled = false } = props
  const [editing, setEditing] = useState(false)
  const servers = selfHostedChoices(props.known, props.selfHosted)
  const host =
    props.choice === "selfHosted" && !props.selfHosted.address
      ? t("options.onboard.signIn.selfHosted")
      : serverHost(serverAddressOf(props.choice, props.selfHosted))

  return (
    // A full-width colon brings its own space.
    <div className="flex flex-wrap items-center justify-center gap-1 text-sm text-muted-foreground [&:lang(zh)]:gap-0">
      <span>{t("options.onboard.server.prefix")}</span>
      <Menu.Root>
        <Menu.Trigger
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
        </Menu.Trigger>
        <Menu.Content align="center" className="w-auto min-w-40">
          <Menu.RadioGroup
            value={
              props.choice === "selfHosted"
                ? selfHostedValue(props.selfHosted)
                : props.choice
            }
            onValueChange={(value) => {
              if (value === "us" || value === "eu") props.onChoose(value)
              const server = servers.find(
                (candidate) => selfHostedValue(candidate) === value,
              )
              if (server) props.onSelfHosted(server)
            }}
          >
            <Menu.RadioItem value="us" closeOnClick>
              bitwarden.com
            </Menu.RadioItem>
            <Menu.RadioItem value="eu" closeOnClick>
              bitwarden.eu
            </Menu.RadioItem>
            {servers.map((server) => (
              <Menu.RadioItem
                key={server.address}
                value={selfHostedValue(server)}
                closeOnClick
              >
                <span className="max-w-64 truncate">
                  {serverHost(server.address)}
                </span>
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
          <Menu.Separator />
          <Menu.Group>
            <Menu.Item onClick={() => setEditing(true)}>
              {servers.length
                ? t("options.onboard.server.addSelfHosted")
                : t("options.onboard.signIn.selfHosted")}
            </Menu.Item>
          </Menu.Group>
        </Menu.Content>
      </Menu.Root>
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
          props.onSelfHosted(server)
        }}
      />
    </div>
  )
}

function SelfHostedDialog(props: {
  open: boolean
  onClose: () => void
  onSave: (server: SelfHostedServer) => void
}) {
  const [address, setAddress] = useState("")
  const [api, setApi] = useState("")
  const [identity, setIdentity] = useState("")
  const [customOpen, setCustomOpen] = useState(false)
  // Each opening sets up a new server.
  useDialogOpening(props.open || null, () => {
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
    <Dialog.Root
      open={props.open}
      onOpenChange={(next) => !next && props.onClose()}
    >
      <Dialog.Content>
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
            props.onSave({ address: checked.address, endpoints })
          }}
        >
          <Dialog.Header>
            <Dialog.Title>
              {t("options.onboard.server.dialogTitle")}
            </Dialog.Title>
            <Dialog.Description>
              {t("options.onboard.server.dialogDescription")}
            </Dialog.Description>
          </Dialog.Header>
          <AddressField
            label={t("options.onboard.signIn.serverUrl")}
            value={address}
            invalid={address.trim() !== "" && checked.address === null}
            onChange={setAddress}
            placeholder="https://vault.example.com"
            autoFocus
          />
          <Collapsible.Root open={customOpen} onOpenChange={setCustomOpen}>
            <Collapsible.Trigger className="flex items-center gap-1 rounded-md text-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronDownIcon
                className={cn(
                  "size-4 transition-transform",
                  !customOpen && "-rotate-90",
                )}
              />
              {t("options.onboard.server.custom")}
            </Collapsible.Trigger>
            <Collapsible.Content>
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
            </Collapsible.Content>
          </Collapsible.Root>
          <Dialog.Footer>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t("options.onboard.server.cancel")}
            </Button>
            <Button type="submit" disabled={!valid}>
              {t("options.onboard.server.save")}
            </Button>
          </Dialog.Footer>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  )
}

function AddressField(props: {
  label: string
  value: string
  invalid: boolean
  onChange: (value: string) => void
  placeholder: string
  autoFocus?: boolean
}) {
  const { onChange, autoFocus = false } = props
  const id = useId()
  const invalidId = `${id}-invalid`
  return (
    <Field>
      <Label htmlFor={id}>{props.label}</Label>
      <Input
        id={id}
        inputMode="url"
        spellCheck={false}
        autoComplete="off"
        value={props.value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={props.placeholder}
        aria-invalid={props.invalid}
        aria-describedby={props.invalid ? invalidId : undefined}
        autoFocus={autoFocus}
      />
      {props.invalid && (
        <span id={invalidId} className="text-xs text-destructive">
          {t("options.onboard.server.invalid")}
        </span>
      )}
    </Field>
  )
}
