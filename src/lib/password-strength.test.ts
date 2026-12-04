import { describe, expect, it } from "vitest"
import { evaluatePasswordStrength } from "./password-strength"

describe("password strength", () => {
  it("scores weak vs strong passwords locally and truncates inputs over 256 chars", () => {
    expect(evaluatePasswordStrength("password123").score).toBeLessThanOrEqual(1)
    expect(evaluatePasswordStrength("password123").level).toBe("weak")
    expect(
      evaluatePasswordStrength("k9#Tv!82qM$pL4@wX7zN").score,
    ).toBeGreaterThanOrEqual(3)
    // Huge password still evaluates quickly because it is truncated to 256 chars.
    const prefix256 =
      "k9#Tv!82qM$pL4@wX7zN3rF&5yH*1uJ^6iK(0oP)8aS-2dD_4fG+7hJ=9kL[1zX]3cV{5bN}7mQ;9wE:2rT,4yU.6iO/8pA~0sD!3fG@5hJ#7kL$9zX%1cV^3bN&5mQ*7wE(9rT)2yU-4iO_6pA+8sD=0fG[2hJ]4kL{6zX}8cV;0bN:3mQ,5wE.7rT/9yU~1iO!4pA@6sD#8fG$0hJ%2kL^4zX&6cV*8bN(0mQ)3wE-5rT_7yU+9iO=1pA[3sD]5fG{7hJ}"
    expect(prefix256.length).toBeGreaterThanOrEqual(256)
    const huge = `${prefix256}password1234567890`
    expect(evaluatePasswordStrength(huge).score).toBeGreaterThanOrEqual(3)
    expect(evaluatePasswordStrength(huge)).toEqual(
      evaluatePasswordStrength(prefix256.slice(0, 256)),
    )
  })
})
