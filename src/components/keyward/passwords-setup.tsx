import { CheckIcon, ChevronRightIcon, CopyIcon } from "lucide-react"
import { Fragment, type ReactNode, useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  COPIED_FEEDBACK_MS,
  useTransientValue,
} from "@/hooks/use-transient-value"
import { t } from "@/lib/i18n"
import { isSetupProblem } from "@/lib/providers/apple/helper-port"
import { REMOVAL_COMMAND } from "@/lib/providers/apple/setup-command"
import { cn } from "@/lib/utils"

/** Whether the browser runs on macOS, the only system that comes with the Passwords helper. */
export async function runsOnMac(): Promise<boolean> {
  try {
    return (await browser.runtime.getPlatformInfo()).os === "mac"
  } catch {
    // Without an answer, the check of the helper tells instead.
    return true
  }
}

/**
 * Whether this computer has Passwords at all, null until the browser says. Only macOS comes with
 * the helper; elsewhere the interface leaves Passwords out.
 */
export function usePasswordsSupported(): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null)
  useEffect(() => {
    void runsOnMac().then(setSupported)
  }, [])
  return supported
}

/** Whether Passwords can be connected on this computer: not at all, after its setup, or now. */
export type PasswordsAvailability = "unsupported" | "needsSetup" | "ready"

/**
 * Where Passwords stands on this computer, null until the check answers. It checks again when the
 * page comes back to the front, as the setup is done or removed in another tab and in Terminal.
 */
export function usePasswordsAvailability(
  active = true,
): PasswordsAvailability | null {
  const [availability, setAvailability] =
    useState<PasswordsAvailability | null>(null)
  useEffect(() => {
    if (!active) return
    let generation = 0
    const check = async () => {
      const request = ++generation
      const mac = await runsOnMac()
      if (request !== generation) return
      if (!mac) return setAvailability("unsupported")
      let next: PasswordsAvailability = "ready"
      try {
        const answer = await callBackground("apple.checkSetup", null)
        if (!answer.reached && isSetupProblem(answer.problem))
          next = "needsSetup"
      } catch {
        // Pairing finds out about the setup by itself.
      }
      if (request === generation) setAvailability(next)
    }
    const checkWhenShown = () => {
      if (document.visibilityState === "visible") void check()
    }
    void check()
    document.addEventListener("visibilitychange", checkWhenShown)
    return () => {
      generation++
      document.removeEventListener("visibilitychange", checkWhenShown)
    }
  }, [active])
  return availability
}

/** A folded section under a setup step, opened by a line of text. */
export function Details({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRightIcon
          className={cn("size-4 transition-transform", open && "rotate-90")}
        />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}

/** A command to paste into Terminal, with a button that copies it. */
export function CommandBox({ command }: { command: string }) {
  const [copied, showCopied] = useTransientValue<true>(COPIED_FEEDBACK_MS)
  const label = copied
    ? t("options.passwordsSetup.copied")
    : t("options.passwordsSetup.copy")
  const copy = () =>
    navigator.clipboard.writeText(command).then(
      () => showCopied(true),
      // The command can still be selected and copied by hand.
      () => {},
    )

  return (
    <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/70 py-1.5 pr-1.5 pl-3">
      {/* Lines end after a slash of the address where they can, not inside a path segment. */}
      <code className="min-w-0 flex-1 py-1 font-mono text-xs leading-5 [overflow-wrap:anywhere] select-all">
        {command.split(/(?<=\/)/).map((part, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts repeat; their position is their identity.
          <Fragment key={index}>
            {index > 0 && <wbr />}
            {part}
          </Fragment>
        ))}
      </code>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        onClick={() => void copy()}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </div>
  )
}

/** The command that takes the setup away again, folded until asked for. */
export function RemovalDetails() {
  return (
    <Details title={t("options.vaults.apple.removal.title")}>
      <div className="flex flex-col gap-3 pt-2">
        <p className="text-sm text-muted-foreground">
          {t("options.vaults.apple.removal.description")}
        </p>
        <CommandBox command={REMOVAL_COMMAND} />
      </div>
    </Details>
  )
}
