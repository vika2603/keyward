import { useEffect, useMemo, useState } from "react"
import { type MessageKey, t } from "@/lib/i18n"
import type { StrengthLevel } from "@/lib/password-strength"
import { cn } from "@/lib/utils"

const LEVEL_LABELS: Record<StrengthLevel, MessageKey> = {
  weak: "popup.security.strength.weak",
  fair: "popup.security.strength.fair",
  good: "popup.security.strength.good",
  strong: "popup.security.strength.strong",
}

const LEVEL_COLORS: Record<StrengthLevel, string> = {
  weak: "bg-destructive",
  fair: "bg-amber-500",
  good: "bg-emerald-500",
  strong: "bg-emerald-600",
}

/** Holds the label's line while there is no level yet, so the meter keeps its height. */
const NO_LABEL = " "

type StrengthEvaluator =
  typeof import("@/lib/password-strength").evaluatePasswordStrength

let loadedEvaluator: StrengthEvaluator | null = null

/** The zxcvbn scorer, loaded on the first meter's first render; null until it has loaded. */
function useStrengthEvaluator(): StrengthEvaluator | null {
  const [evaluator, setEvaluator] = useState(() => loadedEvaluator)
  useEffect(() => {
    if (evaluator) return
    let mounted = true
    import("@/lib/password-strength")
      .then(({ evaluatePasswordStrength }) => {
        loadedEvaluator = evaluatePasswordStrength
        if (mounted) setEvaluator(() => evaluatePasswordStrength)
      })
      // Without the scorer the meter stays empty.
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [evaluator])
  return evaluator
}

const NO_INPUTS: readonly string[] = []

/** Local zxcvbn strength bar for password inputs and generated passwords. */
export function PasswordStrengthMeter({
  password,
  userInputs = NO_INPUTS,
}: {
  password: string
  userInputs?: readonly string[]
}) {
  const evaluate = useStrengthEvaluator()
  const result = useMemo(
    () => (password && evaluate ? evaluate(password, userInputs) : null),
    [password, userInputs, evaluate],
  )
  if (!password) return null
  const level = result?.level
  const filledBars = result ? Math.max(1, result.score) : 0
  const filledColor = level ? LEVEL_COLORS[level] : "bg-muted"
  return (
    <div
      data-testid="password-strength-meter"
      data-level={level}
      className="reveal-row flex items-center gap-2 pt-0.5"
    >
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors",
              bar <= filledBars ? filledColor : "bg-muted",
            )}
          />
        ))}
      </div>
      <span className="text-xs font-medium text-muted-foreground">
        {level ? t(LEVEL_LABELS[level]) : NO_LABEL}
      </span>
    </div>
  )
}
