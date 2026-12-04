import { ZxcvbnFactory } from "@zxcvbn-ts/core"
import * as languageCommon from "@zxcvbn-ts/language-common"

/**
 * zxcvbn scoring and its dictionaries, which take about 400 KB of script and 2 MB of memory once
 * decoded. Pages and the background load this module with import() when they first score a
 * password, so opening a page or waking the background does not decode them.
 */

/** Passwords longer than this are truncated before zxcvbn analysis to avoid quadratic work. */
export const MAX_STRENGTH_INPUT_LENGTH = 256

export type StrengthScore = 0 | 1 | 2 | 3 | 4
export type StrengthLevel = "weak" | "fair" | "good" | "strong"

export interface PasswordStrength {
  score: StrengthScore
  level: StrengthLevel
}

let analyzer: ZxcvbnFactory | null = null

function zxcvbnAnalyzer(): ZxcvbnFactory {
  analyzer ??= new ZxcvbnFactory({
    graphs: languageCommon.adjacencyGraphs,
    dictionary: { ...languageCommon.dictionary },
  })
  return analyzer
}

/** Evaluates password strength locally with zxcvbn (truncated to 256 characters). */
export function evaluatePasswordStrength(
  password: string,
  userInputs: readonly string[] = [],
): PasswordStrength {
  if (!password) return { score: 0, level: "weak" }
  const truncated = password.slice(0, MAX_STRENGTH_INPUT_LENGTH)
  const inputs = userInputs
    .map((value) => value.trim())
    .filter((value) => value.length >= 2)
    .slice(0, 10)
  const result = zxcvbnAnalyzer().check(truncated, inputs)
  const score = result.score as StrengthScore
  let level: StrengthLevel = "weak"
  if (score === 2) level = "fair"
  else if (score === 3) level = "good"
  else if (score >= 4) level = "strong"
  return { score, level }
}
