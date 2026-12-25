// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest"
import { isSavedFields } from "@/lib/saved-fields"
import {
  chooseRole,
  loadFieldRoles,
  userRole,
  withRoleScan,
} from "./field-roles"

afterEach(() => {
  loadFieldRoles(document)
  document.body.replaceChildren()
})

function replace(markup: string) {
  document.body.innerHTML = markup
  const input = document.querySelector("input")
  if (!input) throw new Error("Missing field")
  return input
}

function remember(input: HTMLInputElement) {
  const key = chooseRole(input, "unknown")
  if (typeof key !== "string") throw new Error("No persistent identity")
  const rules = [
    { origin: "https://example.com", key, role: "unknown" as const },
  ]
  expect(isSavedFields(rules)).toBe(true)
  loadFieldRoles(document, rules)
  return key
}

it("recognizes a unique name after a framework replaces the input and form IDs", () => {
  const key = remember(
    replace('<form id=":r1:"><input id="field-89" name="user"></form>'),
  )
  const next = replace(
    '<form id=":r9:"><input id="field-12" name="user"></form>',
  )
  expect(userRole(next)).toBe("unknown")
  expect(chooseRole(next, "auto")).toBe(key)
  next.type = "password"
  expect(userRole(next)).toBeNull()
})

it("persists a unique unnamed field without saving its hint or value", () => {
  const key = remember(
    replace('<input placeholder="API token" value="never-store">'),
  )
  expect(key).not.toContain("API token")
  expect(key).not.toContain("never-store")
  const next = replace('<input placeholder="API token" value="other">')
  expect(
    withRoleScan(
      document,
      () => [next],
      () => userRole(next),
    ),
  ).toBe("unknown")
  expect(userRole(replace('<input placeholder="Account">'))).toBeNull()
})

it("keeps ambiguous corrections local and stops applying a saved rule after duplication", () => {
  const markup = '<input aria-label="Account">'
  remember(replace(markup))
  const next = replace(markup + markup)
  expect(userRole(next)).toBeNull()
  expect(chooseRole(next, "username")).toBeNull()
  expect(userRole(next)).toBe("username")
  expect(userRole(replace("<input>"))).toBeNull()
})

it("does not promise persistence for a generated ID alone or ambiguous hints", () => {
  const first = replace('<input id="input-42">')
  expect(chooseRole(first, "unknown")).toBeNull()
  expect(userRole(first)).toBe("unknown")
  const next = replace(
    '<input id="input-42" placeholder="Key"><input id="input-43" placeholder="Key">',
  )
  expect(userRole(next)).toBeNull()
  expect(chooseRole(next, "unknown")).toBeNull()
})

it("keeps distinct IDs when two fields share a name", () => {
  const markup = '<input name="a" id="one"><input name="a" id="two">'
  remember(replace(markup))
  expect(userRole(replace(markup))).toBe("unknown")
  expect(
    userRole(document.querySelectorAll("input")[1] as HTMLInputElement),
  ).toBeNull()
})
