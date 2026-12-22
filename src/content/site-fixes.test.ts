// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SiteFixRule } from "@/lib/site-fixes"
import { formOf, scopeOf } from "./deep-dom"
import { fillTargets, findFields } from "./field-finder"
import { fieldKey, loadFieldRoles } from "./field-roles"
import { isOccluded, isVisible } from "./field-visibility"
import {
  elementIdentifierOf,
  fillCustomFields,
  setFieldValue,
} from "./fill-dom"
import { setFieldFixesDisabled, siteFixesFor } from "./site-fixes"
import { credentialsAround } from "./submitted-login"
import { stubLayout } from "./test-support"

function requireInput(selector: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(selector)
  if (!found) throw new Error(`Missing input ${selector}`)
  return found
}

function requireElement(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`Missing element ${selector}`)
  return found
}

beforeEach(stubLayout)

afterEach(() => {
  loadFieldRoles(document)
  setFieldFixesDisabled(document, false)
  vi.restoreAllMocks()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

describe("declarative site fixes", () => {
  it("applies domain and pathPrefix rules and falls back to heuristics when selectors miss", () => {
    const rules: SiteFixRule[] = [
      {
        domain: "example.com",
        pathPrefix: "/custom-signin",
        fields: {
          username: ['input[data-custom="acct"]'],
          unknown: ['input[name="ignored"]'],
        },
        formTypeSettings: {
          ".forced-signup": "signup",
        },
        formBoundarySelector: ".boundary",
      },
    ]
    const active = siteFixesFor(
      {
        hostname: "login.example.com",
        pathname: "/custom-signin",
        search: "",
      },
      rules,
    )
    document.body.innerHTML = `
      <div class="boundary">
        <input data-custom="acct" name="opaque">
        <input name="ignored" autocomplete="username">
      </div>
      <div class="forced-signup">
        <input type="password" name="pw">
      </div>`
    const found = findFields(document, undefined, active)
    expect(found.login.map((field) => field.name)).toEqual(["opaque"])
    expect(found.newPassword.map((field) => field.name)).toEqual(["pw"])

    // When a redesigned page no longer matches any rule selector, heuristics still work.
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button>Sign in</button>
      </form>`
    const fallback = findFields(document, undefined, active)
    expect(new Set(fallback.login.map((field) => field.name))).toEqual(
      new Set(["email", "password"]),
    )
  })

  it("disables scanning when failsafeSettings sets maxInputsPerPage to 0", () => {
    const active = siteFixesFor(
      { hostname: "app.roll20.net", pathname: "/editor", search: "" },
      [{ domain: "roll20.net", failsafeSettings: { maxInputsPerPage: 0 } }],
    )
    document.body.innerHTML = `
      <form>
        <input name="email" type="email">
        <input name="password" type="password">
      </form>`
    const found = findFields(document, undefined, active)
    expect(found).toEqual({
      login: [],
      registration: [],
      newPassword: [],
      code: [],
    })
  })

  it("takes a password field as new or current as the fixes say, over the page's own marks", () => {
    const active = siteFixesFor(
      { hostname: "example.com", pathname: "/", search: "" },
      [
        {
          domain: "example.com",
          fields: {
            currentPassword: ['input[name="marked-new"]'],
            newPassword: ['input[name="marked-current"]'],
          },
          formTypeSettings: { ".forced-login": "login" },
        },
      ],
    )
    document.body.innerHTML = `
      <form class="forced-login">
        <input name="user" autocomplete="username">
        <input type="password" name="in-login-form" autocomplete="new-password">
      </form>
      <form>
        <input type="password" name="marked-new" autocomplete="new-password">
        <input type="password" name="marked-current" autocomplete="current-password">
      </form>`
    const found = findFields(document, undefined, active)
    expect(found.newPassword.map((field) => field.name)).toEqual([
      "marked-current",
    ])
  })
})

describe("DOM recognition edge cases", () => {
  it("ignores a full-page wrapper form and narrows scope to the local login container", () => {
    const filler = "<div><span>item</span></div>".repeat(60)
    document.body.innerHTML = `
      <form id="aspnetForm">
        <header><nav><input type="text" name="site_search" placeholder="Search"></nav></header>
        <main>
          ${filler}
          <div class="login-box">
            <input type="text" name="member_id">
            <input type="password" name="pass">
            <button type="submit">Sign in</button>
          </div>
        </main>
      </form>`
    const password = requireInput("[name=pass]")
    const member = requireInput("[name=member_id]")
    expect(formOf(password)).toBeNull()
    expect(scopeOf(password)).toBe(document.querySelector(".login-box"))
    expect(fillTargets(password).username).toBe(member)
  })

  it("ignores an aria-label that merely mirrors the field's own value", () => {
    document.body.innerHTML = `
      <form>
        <input type="text" name="task" aria-label="Login screen redesign" value="Login screen redesign">
      </form>`
    const found = findFields(document)
    expect(found.login).toEqual([])
  })

  it("flips outbound navigation links when the submit button is generic", () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button type="submit">Continue</button>
        <a href="/login">Already have an account? Sign in</a>
      </form>`
    expect(findFields(document).newPassword.map((field) => field.name)).toEqual(
      ["password"],
    )

    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button type="submit">Continue</button>
        <a href="/signup">Create an account</a>
      </form>`
    expect(findFields(document).newPassword).toEqual([])
  })

  it("treats clipped elements, faded ancestors and occluded fields as hidden or blocked", () => {
    document.body.innerHTML = `
      <form>
        <input name="clipped" style="clip-path: inset(100%)">
        <input name="legacy-clipped" style="clip: rect(0px, 0px, 0px, 0px)">
        <div style="opacity: 0"><input name="faded-ancestor"></div>
        <input name="visible" type="text">
        <div id="cover"></div>
      </form>`
    const byName = (name: string) => requireInput(`[name=${name}]`)
    expect(isVisible(byName("clipped"))).toBe(false)
    expect(isVisible(byName("legacy-clipped"))).toBe(false)
    expect(isVisible(byName("faded-ancestor"))).toBe(false)
    expect(isVisible(byName("visible"))).toBe(true)

    const cover = requireElement("#cover")
    Object.defineProperty(document, "elementFromPoint", {
      value: () => cover,
      configurable: true,
    })
    expect(isOccluded(byName("visible"))).toBe(true)
    Object.defineProperty(document, "elementFromPoint", {
      value: () => byName("visible"),
      configurable: true,
    })
    expect(isOccluded(byName("visible"))).toBe(false)
  })

  it("treats a field as hidden when a box around it clips its content to no height or width", () => {
    document.body.innerHTML = `
      <form>
        <div style="overflow-y: hidden; height: 0px"><div><input name="shut" type="password"></div></div>
        <div style="overflow-x: clip; width: 0px"><input name="shut-sideways"></div>
        <div style="overflow-x: hidden; overflow-y: hidden"><input name="clipped-by-roomy-box"></div>
        <div style="height: 0px"><input name="overflowing-unclipped"></div>
        <div style="overflow-y: hidden; height: 0px"><input name="out-of-flow" style="position: absolute"></div>
        <div style="overflow-y: hidden; height: 0px"><div style="position: fixed"><input name="in-fixed-box"></div></div>
      </form>`
    // Overflow is set by its longhands, which a browser computes from the shorthand and happy-dom does not.
    // The layout is a browser's: the inputs keep their size, and a box set to 0px has none that way.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const width = this.style.width === "0px" ? 0 : 200
        const height = this.style.height === "0px" ? 0 : 32
        return new DOMRect(10, 10, width, height)
      },
    )
    const byName = (name: string) => requireInput(`[name=${name}]`)

    expect(isVisible(byName("shut"))).toBe(false)
    expect(isVisible(byName("shut-sideways"))).toBe(false)
    expect(isVisible(byName("clipped-by-roomy-box"))).toBe(true)
    expect(isVisible(byName("overflowing-unclipped"))).toBe(true)
    expect(isVisible(byName("out-of-flow"))).toBe(true)
    expect(isVisible(byName("in-fixed-box"))).toBe(true)
  })

  it("never pairs a username field with a new-password field when filling a saved login", () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="new-pw" autocomplete="new-password">
      </form>`
    const email = requireInput("[name=email]")
    expect(fillTargets(email)).toEqual({ username: email, password: null })
  })
})

describe("filling and custom fields", () => {
  it("dispatches keyboard/input/change events and re-applies if a listener resets the value", () => {
    document.body.innerHTML = `<input name="user">`
    const input = requireInput("[name=user]")
    const events: string[] = []
    let clearedOnce = false
    for (const type of ["keydown", "input", "keyup", "change"]) {
      input.addEventListener(type, () => {
        events.push(type)
        if (type === "input" && !clearedOnce) {
          clearedOnce = true
          input.value = ""
        }
      })
    }
    setFieldValue(input, "alice")
    expect(input.value).toBe("alice")
    expect(events).toEqual([
      "keydown",
      "input",
      "keyup",
      "change",
      "input",
      "change",
    ])
  })

  it("fills select, textarea and radio controls and supports prefixes, regex and csv matchers", () => {
    document.body.innerHTML = `
      <form>
        <input name="username">
        <input type="password" name="password">
        <select id="region_select" name="region">
          <option value="us">United States</option>
          <option value="eu">Europe</option>
        </select>
        <textarea name="security_answer" placeholder="Your answer"></textarea>
        <input type="radio" name="plan" value="personal" id="plan-p">
        <input type="radio" name="plan" value="team" id="plan-t">
        <input type="text" id="tenant-01" name="org" placeholder="Company code">
      </form>`
    const username = requireInput("[name=username]")
    const password = requireInput("[name=password]")
    fillCustomFields(
      username,
      [
        { name: "id=region_select", text: "Europe" },
        { name: "placeholder=csv=answer, your answer", text: "Fluffy" },
        { name: "name=plan", text: "team" },
        { name: "id=regex=^tenant-\\d+$", text: "ACME" },
      ],
      [username, password],
    )
    expect(
      document.querySelector<HTMLSelectElement>("#region_select")?.value,
    ).toBe("eu")
    expect(
      document.querySelector<HTMLTextAreaElement>("[name=security_answer]")
        ?.value,
    ).toBe("Fluffy")
    expect(document.querySelector<HTMLInputElement>("#plan-t")?.checked).toBe(
      true,
    )
    expect(document.querySelector<HTMLInputElement>("#tenant-01")?.value).toBe(
      "ACME",
    )
  })

  it("extracts the best element identifier in priority order", () => {
    document.body.innerHTML = `
      <form>
        <input id="acct-id" name="acct-name" placeholder="Account">
        <input name="only-name" placeholder="Placeholder">
        <input aria-label="Tenant code">
        <label>Member number <input type="text" class="labeled"></label>
      </form>`
    expect(elementIdentifierOf(document.getElementById("acct-id"))).toBe(
      "acct-id",
    )
    expect(
      elementIdentifierOf(document.querySelector("[name=only-name]")),
    ).toBe("only-name")
    expect(
      elementIdentifierOf(document.querySelector('[aria-label="Tenant code"]')),
    ).toBe("Tenant code")
    expect(elementIdentifierOf(document.querySelector(".labeled"))).toBe(
      "Member number",
    )
  })
})

describe("field role precedence", () => {
  it("keeps standalone fields isolated from a different form during fill and submission", () => {
    document.body.innerHTML =
      '<input id="loose" autocomplete="username" value="standalone"><form><input type="password" value="separate"></form>'
    const loose = requireInput("#loose")
    expect(fillTargets(loose).password).toBeNull()
    expect(credentialsAround(loose)).toMatchObject({
      username: "standalone",
      password: "",
    })
  })
  it("does not fill an old login into a new-password field", () => {
    document.body.innerHTML =
      '<form><input type="password" autocomplete="new-password"></form>'
    expect(fillTargets(requireInput("input")).password).toBeNull()
  })
  it("uses a unique visible fallback per form and reevaluates after DOM changes", () => {
    const fixes = siteFixesFor(new URL("https://example.com/login"), [
      {
        domain: "example.com",
        fields: {
          username: ['input[name="primary"]', 'input[name="secondary"]'],
          currentPassword: ['input[name="fake"]'],
        },
      },
    ])
    document.body.innerHTML = `
      <form><input name="primary" readonly><input name="secondary" id="fallback"></form>
      <form><input name="primary" style="display:none"><input name="secondary" id="visible"></form>
      <form><input name="primary"><input name="primary"><input name="secondary" id="unique"></form>
      <form><input name="primary" id="first"><input name="secondary"><input name="fake"></form>`
    const found = () =>
      findFields(document, undefined, fixes).login.map((input) => input.id)
    expect(found()).toEqual(["fallback", "visible", "unique", "first"])
    requireInput("#first").disabled = true
    expect(found()).toEqual(["fallback", "visible", "unique", ""])
  })

  it("respects the same ignored field in detection, targeted filling, custom fields and submission", () => {
    vi.spyOn(document, "location", "get").mockReturnValue(
      new URL("https://github.com/login") as unknown as Location,
    )
    document.body.innerHTML =
      '<form><input id="q" aria-label="Filter" autocomplete="username" value="query"><input type="password" value="example"></form>'
    const input = requireInput("#q")
    const password = requireInput('[type="password"]')
    expect(findFields(document).login).toEqual([password])
    expect(fillTargets(input)).toEqual({ username: null, password: null })
    expect(fillTargets(password).username).toBeNull()
    fillCustomFields(password, [{ name: "id=q", text: "overwrite" }], [])
    expect(input.value).toBe("query")
    expect(credentialsAround(password)?.username).toBe("")
    loadFieldRoles(document, [{ key: fieldKey(input) ?? "", role: "username" }])
    expect(fillTargets(password).username).toBe(input)
    expect(credentialsAround(password)?.username).toBe("query")
    loadFieldRoles(document)
    setFieldFixesDisabled(document, true)
    expect(fillTargets(password).username).toBe(input)
    setFieldFixesDisabled(document, false)
    expect(fillTargets(password).username).toBeNull()
  })

  it("does not turn an ordinary text field into a password or disable scan limits", () => {
    const fixes = siteFixesFor(new URL("https://fedex.com/login"))
    document.body.innerHTML = '<form><input id="password" type="text"></form>'
    expect(findFields(document, undefined, fixes).login).toEqual([])
    expect(
      siteFixesFor(new URL("https://roll20.net/"), undefined, true)
        .maxInputsPerPage,
    ).toBe(0)
  })
})
