import { expect, it } from "vitest"
import { searchMatcher } from "./search-text"

it("matches all words across records regardless of order, accents or case", () => {
  const matches = searchMatcher("  RÉSUMÉ   cafe  uber ")
  expect(matches("Café Résumé Über")).toBe(true)
  expect(matches("UBER\ncafe\nresume")).toBe(true)
  expect(matches("Plain text")).toBe(false)
  expect(matches("Résumé Café")).toBe(false)
  expect(searchMatcher("montreal")("Montréal")).toBe(true)
})

it("does not match an empty query", () => {
  expect(searchMatcher("  \n ")("anything")).toBe(false)
})
