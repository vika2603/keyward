import { CheckIcon, CopyIcon, RefreshCwIcon } from "lucide-react"
import { Fragment, useCallback, useRef } from "react"
import { callBackground } from "@/background/api"
import { useCopyThrough } from "@/components/keyward/copy-through"
import { notifyError } from "@/components/keyward/notify"
import { PasswordStrengthMeter } from "@/components/keyward/password-strength-meter"
import { BusyButton, Button } from "@/components/ui/button"
import { useCopiedFeedback } from "@/hooks/use-copied-feedback"
import type { GeneratorKind } from "@/lib/generator"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { SecretText } from "../detail/detail-parts"
import { recordShown } from "./use-generator-state"

/** A generated passphrase or username, which may wrap after its "+" and "@" rather than mid-word. */
function WrappingText({ value }: { value: string }) {
  return value.split(/(?<=[+@])/).map((part, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: parts repeat; their position is their identity.
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}

/** The value generated for the kind, with the buttons that regenerate and copy it. */
export function GeneratedValueCard(props: {
  kind: GeneratorKind
  /** Null while it cannot be generated yet. */
  value: string | null
  /** What the kind needs before it can be generated, if anything. */
  missingInputHint: string | null
  onRegenerate: (() => void) | undefined
  busy: boolean
}) {
  const { kind, value } = props
  const [copiedValue, showCopied] = useCopiedFeedback<string>()
  const copied = value !== null && copiedValue === value
  const valueRef = useRef<HTMLDivElement>(null)

  const copy = useCallback(async () => {
    if (value === null) return
    try {
      // Kept with its kind right away, since another value may replace it before it settles.
      await recordShown(value, kind)
      if (kind === "username")
        await callBackground("popup.copyText", { text: value })
      else await callBackground("generator.copy", { password: value })
      showCopied(value)
    } catch (error) {
      notifyError(error)
    }
  }, [value, kind, showCopied])
  useCopyThrough(
    valueRef,
    useCallback(() => void copy(), [copy]),
  )

  // The copy is announced on its own; a label that changed too would be read out twice.
  const copyLabel = t("popup.generator.copy")
  return (
    <div className="flex shrink-0 flex-col gap-4 pt-2 pb-2">
      {/* Reserve one password line and its strength meter while editing the symbol set. */}
      <div
        className={cn(
          "flex min-w-0 flex-col gap-2.5",
          kind === "password" && "min-h-14",
        )}
      >
        {value !== null ? (
          <div
            ref={valueRef}
            data-testid="generated-value"
            className={cn(
              "font-mono text-xl leading-7 font-medium select-all",
              kind === "password" ? "break-all" : "[overflow-wrap:anywhere]",
            )}
          >
            {kind === "password" ? (
              <SecretText value={value} />
            ) : (
              <WrappingText value={value} />
            )}
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">
            {props.missingInputHint ?? "…"}
          </span>
        )}
        {kind === "passphrase" && value !== null && (
          <span className="text-xs text-muted-foreground">
            {t("popup.generator.passphraseLength", { count: value.length })}
          </span>
        )}
        {kind !== "username" && value !== null && (
          <PasswordStrengthMeter password={value} />
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <BusyButton
          variant="outline"
          size="lg"
          busy={props.busy}
          icon={<RefreshCwIcon />}
          disabled={value === null || !props.onRegenerate}
          onClick={props.onRegenerate}
        >
          {t("popup.generator.regenerate")}
        </BusyButton>
        <Button
          size="lg"
          aria-label={copyLabel}
          disabled={value === null}
          onClick={() => void copy()}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? t("popup.copied") : copyLabel}
        </Button>
      </div>
    </div>
  )
}
