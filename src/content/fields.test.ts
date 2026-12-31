// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defaultGeneratorOptions, generatePassword } from "@/lib/generator"
import { fieldRulesFrom, passwordLimitsFor } from "@/lib/password-rules"
import {
  codeBoxes,
  fillTargets,
  findFields,
  newPasswordTargets,
  registrationRules,
} from "./field-finder"
import { fillCodeField, fillCustomFields } from "./fill-dom"
import { passwordHints } from "./password-hints"
import { credentialsAround } from "./submitted-login"
import { stubLayout } from "./test-support"

/** The fields a scan of the page finds, by the part they play. */
function scan() {
  return findFields(document)
}

/** The fields' names; the order a scan lists them in plays no part. */
function names(fields: readonly HTMLInputElement[]): Set<string> {
  return new Set(fields.map((input) => input.name))
}

function field(name: string, root: ParentNode = document): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>(`[name="${name}"]`)
  if (!found) throw new Error(`No field named ${name}`)
  return found
}

function type(name: string, value: string, root?: ParentNode): void {
  field(name, root).value = value
}

beforeEach(stubLayout)

afterEach(() => {
  vi.restoreAllMocks()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

describe("a sign-in form", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email" autocomplete="username">
        <input type="password" name="password" autocomplete="current-password">
        <input type="checkbox" name="remember">
        <button>Sign in</button>
      </form>`
  })

  it("finds and fills the same login from either field and reads the submitted values", () => {
    const found = scan()
    expect(names(found.login)).toEqual(new Set(["email", "password"]))
    expect(found.newPassword).toEqual([])
    expect(found.code).toEqual([])
    for (const anchor of ["email", "password"])
      expect(fillTargets(field(anchor))).toEqual({
        username: field("email"),
        password: field("password"),
      })
    type("email", " user@example.com ")
    type("password", "{{SECRET_xbfqywla}}")
    expect(credentialsAround(field("password"))).toEqual({
      username: "user@example.com",
      password: "{{SECRET_xbfqywla}}",
      newPassword: false,
    })
  })

  it("keeps its password field while the page shows the password in plain text", () => {
    scan()
    field("password").type = "text"
    expect(names(scan().login)).toEqual(new Set(["email", "password"]))
    expect(fillTargets(field("email")).password).toBe(field("password"))
    type("email", "user@example.com")
    type("password", "{{SECRET_xbfqywla}}")
    expect(credentialsAround(field("password"))?.password).toBe(
      "{{SECRET_xbfqywla}}",
    )
  })

  it("keeps a sign-up form beside it new while the page shows its password in plain text", () => {
    document.body.innerHTML = `
      <form>
        <input name="acct" autocomplete="username">
        <input type="password" name="pw" autocomplete="current-password">
        <input type="submit" value="login">
      </form>
      <a href="forgot">Forgot your password?</a>
      <form>
        <input name="account" autocomplete="username">
        <input type="password" name="secret" autocomplete="new-password">
        <input type="submit" value="create account">
      </form>`
    scan()
    field("pw").type = "text"
    expect(names(scan().newPassword)).toEqual(new Set(["secret"]))
  })

  it("takes no text field for a password by its name or marks alone", () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="text" name="password" autocomplete="new-password">
      </form>`
    expect(scan().newPassword).toEqual([])
    expect(fillTargets(field("email")).password).toBeNull()
  })

  it("leaves out fields that are hidden, disabled or read-only", () => {
    document.body.innerHTML = `
      <form>
        <input name="hidden-user" style="display: none">
        <input name="faded-user" style="opacity: 0">
        <input name="disabled-user" disabled>
        <input name="read-only-user" readonly>
        <input type="password" name="password">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["password"]))
  })

  it("takes a field for an email address as the username, but not one for a street address", () => {
    document.body.innerHTML = `
      <form>
        <input name="street" placeholder="Street address">
        <input type="email" name="email" placeholder="Email address">
        <input type="password" name="password">
      </form>
      <form>
        <input name="login" aria-label="Username or email address">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["email", "password", "login"]))
    expect(fillTargets(field("password")).username).toBe(field("email"))
  })

  it("uses the login identifier before an extra text field for both filling and saving", () => {
    document.body.innerHTML = `
      <form>
        <input name="username">
        <input name="domain">
        <input type="password" name="password">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["username", "password"]))
    expect(fillTargets(field("password")).username).toBe(field("username"))
    type("username", "member")
    type("domain", "team")
    type("password", "example-only")
    expect(credentialsAround(field("password"))?.username).toBe("member")
  })

  it("does not look past another password or outside the form for a better identifier", () => {
    document.body.innerHTML = `
      <form>
        <input name="email">
        <input type="password" name="first" autocomplete="current-password">
        <input name="member">
        <input type="password" name="second" autocomplete="current-password">
      </form>
      <input name="emailAddress"><input name="local"><input name="plain" type="password">`
    expect(fillTargets(field("second")).username).toBe(field("member"))
    expect(fillTargets(field("plain")).username).toBe(field("local"))
  })

  it("keeps the closest of two login identifiers", () => {
    document.body.innerHTML = `<form><input type="email" name="contact"><input name="userId">
      <input type="password" name="password"></form>`
    expect(fillTargets(field("password")).username).toBe(field("userId"))
    document.body.innerHTML = `<form><input name="email"><input name="phone">
      <input type="password" name="password"></form>`
    expect(fillTargets(field("password")).username).toBe(field("phone"))
  })

  it("takes the page's mark for a username over the field's type and names, and passes over decoys", () => {
    document.body.innerHTML = `
      <form>
        <input name="fakeusernameremembered">
        <input type="password" name="fakepasswordremembered">
        <input type="search" name="userID" autocomplete="username">
        <input type="password" name="password">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["userID", "password"]))
    expect(scan().newPassword).toEqual([])
    expect(fillTargets(field("password")).username).toBe(field("userID"))
  })

  it("recognizes a login form that suppresses autofill only with corroborating signals", () => {
    document.body.innerHTML = `
      <form name="formLogin"><input name="account">
        <input type="password" name="secret" autocomplete="new-password">
        <button type="submit">Entrar</button></form>
      <form id="login-form"><input name="account">
        <input type="password" name="newSecret" autocomplete="new-password">
        <button>Log in</button></form>
      <form name="login"><input name="account">
        <input type="password" name="step" autocomplete="new-password">
        <button>Continue</button></form>
      <form><input name="account">
        <input type="password" name="marked" autocomplete="new-password">
        <button>Sign in</button></form>
      <form id="sign-in"><input name="account">
        <input type="password" name="pair" autocomplete="new-password">
        <input type="password" name="repeat" autocomplete="new-password">
        <button>Sign in</button></form>`
    expect(names(scan().newPassword)).toEqual(
      new Set(["newSecret", "step", "marked", "pair", "repeat"]),
    )
    expect(fillTargets(field("secret")).username).toBe(field("account"))
  })

  it("keeps a password marked new-password as the login's when a forgot-password link is near", () => {
    document.body.innerHTML = `
      <div>
        <form>
          <input name="username">
          <input type="password" name="password" autocomplete="new-password">
        </form>
        <a href="/reset">Forgot password?</a>
      </div>`
    expect(names(scan().login)).toEqual(new Set(["username", "password"]))
    expect(scan().newPassword).toEqual([])
  })
})

describe("a sign-up form", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="password" autocomplete="new-password">
        <input type="password" name="confirm" autocomplete="new-password">
      </form>`
  })

  it("offers and fills the generated password in both registration fields", () => {
    const { login, newPassword } = scan()
    const expected = new Set(["password", "confirm"])
    expect(names(newPassword)).toEqual(expected)
    expect(login).toEqual([])
    expect(names(newPasswordTargets(field("password"), newPassword))).toEqual(
      expected,
    )
  })

  it("takes a second password field that asks to confirm as a new password and its confirmation", () => {
    document.body.innerHTML = `
      <form>
        <input type="password" name="password">
        <input type="password" name="confirmPassword">
      </form>`
    expect(names(scan().newPassword)).toEqual(
      new Set(["password", "confirmPassword"]),
    )
  })

  it("takes two password fields after a username as a new password and its confirmation", () => {
    document.body.innerHTML = `
      <form>
        <input name="username">
        <input type="password" name="first">
        <input type="password" name="second">
      </form>`
    expect(names(scan().newPassword)).toEqual(new Set(["first", "second"]))
    expect(scan().login).toEqual([])
  })

  it("takes a password field as new when its label or placeholder says so, in several languages", () => {
    document.body.innerHTML = `
      <form><label>Create password <input type="password" name="create"></label></form>
      <form><label for="nuova">Nuova password</label><input type="password" id="nuova" name="nuova"></form>
      <form><input type="password" name="choose" placeholder="Choose a password"></form>`
    expect(names(scan().newPassword)).toEqual(
      new Set(["create", "nuova", "choose"]),
    )
  })

  it("keeps a sign-in password whose label mentions signing up the login's", () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <label>Password <input type="password" name="password"></label>
        <small>Enter the password used to sign up</small>
      </form>
      <form>
        <label>Enter the password used to sign up <input type="password" name="described"></label>
      </form>`
    expect(scan().newPassword).toEqual([])
  })

  it.each([
    [
      "registration",
      '<input type="email" name="email">',
      "<button> Create account </button>",
      true,
    ],
    [
      "conflicting submits",
      "",
      '<button type="submit">Sign up</button><input type="submit" value="Log in">',
      false,
    ],
    [
      "recovery link",
      "",
      '<a href="/forgot">Forgot password?</a><button>Join</button>',
      false,
    ],
    [
      "login submit",
      '<input name="user">',
      '<button type="submit">Log In</button><button type="button">Register for web access</button>',
      false,
    ],
    [
      "registration submit",
      '<input name="first-name"><input name="last-name"><input name="phone"><input type="email" name="address">',
      '<button type="submit">Create account</button><button type="button">Sign in</button>',
      true,
    ],
    [
      "password requirements",
      '<input type="email" name="email">',
      "<p>Use at least 8 characters.</p><button>Continue</button>",
      true,
    ],
  ] as const)(
    "classifies a lone password using the form's %s",
    (_, fields, actions, registration) => {
      document.body.innerHTML = `<form>${fields}<input type="password" name="password">${actions}</form>`
      const { login, newPassword } = scan()
      expect(names(newPassword)).toEqual(
        new Set(registration ? ["password"] : []),
      )
      if (registration) expect(login).toEqual([])
      else expect(login).toContain(field("password"))
    },
  )

  it("uses adjacent registration controls outside a form", () => {
    document.body.innerHTML = `<div>
      <div><input type="email" name="email"></div>
      <div><input type="password" name="password"></div>
      <div role="button">Register</div>
    </div>`
    expect(names(scan().newPassword)).toEqual(new Set(["password"]))
  })

  it.each(["Sign in", "创建账号"])(
    "uses each form's own submit action on a mixed page headed %s",
    (heading) => {
      document.body.innerHTML = `
      <h1>${heading}</h1><h2>${heading}</h2><h2>${heading}</h2><h2>${heading}</h2>
      <form><input type="password" name="first"><button type="submit" aria-label="登录"><svg></svg></button></form>
      <form><input type="password" name="second"><button type="submit" aria-label="Create account"></button></form>`
      expect(names(scan().newPassword)).toEqual(new Set(["second"]))
      expect(names(scan().login)).toEqual(new Set(["first"]))
    },
  )

  it("does not let a social sign-in button cancel registration on the same form", () => {
    document.body.innerHTML = `
      <form><button>Sign in with Google</button><input type="password" name="first"><button>Create account</button></form>
      <form><button>Sign up with Google</button><input type="password" name="second"><button>Log in</button></form>`
    expect(names(scan().newPassword)).toEqual(new Set(["first"]))
    expect(names(scan().login)).toEqual(new Set(["second"]))
  })

  it("uses an explicit submit action when another button offers the opposite flow", () => {
    document.body.innerHTML = `
      <form><button>Sign in</button><input type="password" name="secretA"><button type="submit">Register</button></form>
      <form><button>Register</button><input type="password" name="secretB"><button type="submit">Sign in</button></form>`
    expect(names(scan().newPassword)).toEqual(new Set(["secretA"]))
    expect(names(scan().login)).toEqual(new Set(["secretB"]))
  })

  it("uses an unambiguous registration form name for a generic step, without overriding a login", () => {
    document.body.innerHTML = `
      <form id="create-account"><input type="password" name="p1"><button>Continue</button></form>
      <form name="signUpForm"><input type="password" name="p2"><button>Next</button></form>
      <form id="signup"><input type="password" name="p3"><button>Log in</button></form>
      <form id="signInSignUp"><input type="password" name="p4"><button>Next</button></form>
      <form id="registration"><input type="password" name="p5" autocomplete="current-password"><button>Next</button></form>`
    expect(names(scan().newPassword)).toEqual(new Set(["p1", "p2"]))
    expect(names(scan().login)).toEqual(new Set(["p3", "p4", "p5"]))
  })

  it("judges a lone password field with no buttons by the page's headings and address", () => {
    document.body.innerHTML = `
      <h1>Create Your Apple ID</h1>
      <div><input type="password" name="password"></div>`
    expect(names(scan().newPassword)).toEqual(new Set(["password"]))

    document.body.innerHTML = `<div><input type="password" name="password"></div>`
    history.replaceState(null, "", "/users/sign_up")
    expect(names(scan().newPassword)).toEqual(new Set(["password"]))
    history.replaceState(null, "", "/users/sign_in")
    expect(scan().newPassword).toEqual([])
    history.replaceState(null, "", "/")
  })

  it("overrules a current-password mark only for a form that clearly signs up", () => {
    const form = (fields: string) => `
      <form>
        ${fields}
        <input type="password" name="password" autocomplete="current-password">
        <button>Sign Up</button>
      </form>`
    document.body.innerHTML = form(
      '<input name="user"><input type="email" name="email"><input name="phone"><input name="birthday"><input name="code">',
    )
    expect(names(scan().newPassword)).toEqual(new Set(["password"]))
    document.body.innerHTML = form('<input name="user">')
    expect(scan().newPassword).toEqual([])
  })

  it("reads the new password it submits", () => {
    type("email", "user@example.com")
    type("password", "{{SECRET_0rjx6wrn}}")
    type("confirm", "{{SECRET_0rjx6wrn}}")
    expect(credentialsAround(field("confirm"))).toEqual({
      username: "user@example.com",
      password: "{{SECRET_0rjx6wrn}}",
      newPassword: true,
    })
  })
})

describe("a change-password form", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <form>
        <input type="hidden" name="username" autocomplete="username" value="user@example.com">
        <input type="password" name="first">
        <input type="password" name="second">
        <input type="password" name="third">
      </form>`
  })

  it("keeps the first password current when the username is visible", () => {
    field("username").type = "text"
    const { login, newPassword } = scan()
    expect(names(login)).toEqual(new Set(["username", "first"]))
    expect(names(newPassword)).toEqual(new Set(["second", "third"]))
  })

  it("keeps the first of two unclear password fields as the current one", () => {
    document.body.innerHTML = `
      <form>
        <input type="password" name="first">
        <input type="password" name="second">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["first"]))
    expect(names(scan().newPassword)).toEqual(new Set(["second"]))
  })

  it("reads the current and new passwords with a hidden username", () => {
    const { login, newPassword } = scan()
    expect(names(login)).toEqual(new Set(["first"]))
    expect(names(newPassword)).toEqual(new Set(["second", "third"]))
    type("first", "{{SECRET_10fh9udf}}")
    type("second", "{{SECRET_0rjx6wrn}}")
    type("third", "{{SECRET_0rjx6wrn}}")
    expect(credentialsAround(field("third"))).toEqual({
      username: "user@example.com",
      password: "{{SECRET_0rjx6wrn}}",
      currentPassword: "{{SECRET_10fh9udf}}",
      newPassword: true,
    })
  })
})

describe("the password step of a two-step sign-in", () => {
  const password = '<input type="password" name="password">'
  it.each([
    [
      "hidden username beside IDs and tokens",
      `<input type="hidden" name="user_id" value="48213">
      <input type="hidden" name="login_token" value="a8f3c">
      <input type="hidden" name="username" value="user@example.com">${password}`,
      "user@example.com",
    ],
    [
      "unmasked sign-in address",
      `<p>Recovery address r***@example.org</p><p>Signed in as <b>user@example.com</b></p>${password}<button>Next</button>`,
      "user@example.com",
    ],
    [
      "login flag",
      `<input type="hidden" name="login_type" value="password">${password}`,
      undefined,
    ],
    [
      "help link and footer",
      `<p>Locked out? <a href="mailto:help@example.com">help@example.com</a></p>${password}<p>Questions? support@example.com</p><button>Next</button>`,
      undefined,
    ],
  ] as const)(
    "identifies the account shown on a password step with a %s",
    (_, hints, expected) => {
      document.body.innerHTML = `<form>${hints}</form>`
      type("password", "example")
      const login = credentialsAround(field("password"))
      expect(login?.username).toBe("")
      expect(login?.usernameOnPage).toBe(expected)
    },
  )

  it("leaves it out when the form has a username field", () => {
    document.body.innerHTML = `
      <form>
        <p>Questions? support@example.com</p>
        <input name="username">
        <input type="password" name="password">
      </form>`
    type("username", "someone")
    type("password", "{{SECRET_xbfqywla}}")
    expect(credentialsAround(field("password"))).toEqual({
      username: "someone",
      password: "{{SECRET_xbfqywla}}",
      newPassword: false,
    })
  })
})

describe("the first step of a two-step sign-in", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <form>
        <input name="identifier" placeholder="Email or phone">
        <button>Next</button>
      </form>
      <form>
        <input name="query" placeholder="Search">
      </form>`
  })

  it("offers logins on a lone field only when its names call it a login identifier", () => {
    document.body.innerHTML = `
      <div><input name="q" placeholder="Accounts" autocomplete="off"></div>
      <form><input name="account" placeholder="Account"><button>Next</button></form>
      <form><input name="username" placeholder="Username"><button>Next</button></form>`
    expect(names(scan().login)).toEqual(new Set(["username"]))
  })

  it("offers, fills and reads only the first-step username", () => {
    expect(names(scan().login)).toEqual(new Set(["identifier"]))
    expect(fillTargets(field("identifier"))).toEqual({
      username: field("identifier"),
      password: null,
    })
    type("identifier", "user@example.com")
    expect(credentialsAround(field("identifier"))).toEqual({
      username: "user@example.com",
      password: "",
      newPassword: false,
    })
  })
})

describe("a one-time code", () => {
  it.each([
    ["one-character", 'maxlength="1"', "digit-2"],
    ["square", 'inputmode="numeric"', "digit-0"],
  ])(
    "recognizes six %s boxes as one code and fills each digit",
    (kind, attrs, anchor) => {
      if (kind === "square")
        vi.spyOn(
          HTMLElement.prototype,
          "getBoundingClientRect",
        ).mockReturnValue(new DOMRect(10, 10, 48, 48))
      const boxes = Array.from(
        { length: 6 },
        (_, i) =>
          `<input name="digit-${i}" autocomplete="one-time-code" ${attrs}>`,
      )
      document.body.innerHTML = `<form>${boxes.join("")}</form>`
      expect(names(scan().code)).toEqual(new Set(["digit-0"]))
      expect(codeBoxes(field("digit-3"))).toHaveLength(6)
      fillCodeField(field(anchor), "123456")
      expect(
        [...document.querySelectorAll("input")].map((box) => box.value),
      ).toEqual([..."123456"])
    },
  )

  it("split over five to eight unlabelled one-character boxes counts once", () => {
    const boxes = (count: number, attributes = "") =>
      Array.from(
        { length: count },
        (_, index) =>
          `<input name="box-${index}" type="tel" maxlength="1" ${attributes}>`,
      ).join("")
    for (const count of [5, 6, 8]) {
      document.body.innerHTML = `<form>${boxes(count)}</form>`
      expect(names(scan().code)).toEqual(new Set(["box-0"]))
    }
    for (const row of [
      boxes(4),
      boxes(9),
      boxes(6, 'placeholder="SMS"'),
      boxes(6, 'autocomplete="cc-number"'),
    ]) {
      document.body.innerHTML = `<form>${row}</form>`
      expect(scan().code).toEqual([])
    }
  })

  it("goes whole into a single field", () => {
    document.body.innerHTML = `
      <form>
        <input name="otp" maxlength="6" inputmode="numeric">
        <input name="sms-code" placeholder="SMS verification code">
      </form>`
    expect(names(scan().code)).toEqual(new Set(["otp"]))
    fillCodeField(field("otp"), "123456")
    expect(field("otp").value).toBe("123456")
  })
})

describe("a form in a shadow root", () => {
  it("is found and filled like one in the page", () => {
    document.body.innerHTML = "<sign-in-box></sign-in-box>"
    const shadow = document
      .querySelector("sign-in-box")
      ?.attachShadow({ mode: "open" })
    if (!shadow) throw new Error("No shadow root")
    shadow.innerHTML = `
      <form>
        <input name="username">
        <input type="password" name="password">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["username", "password"]))
    expect(fillTargets(field("username", shadow)).password).toBe(
      field("password", shadow),
    )
  })

  it("belongs to the page's form around its host", () => {
    document.body.innerHTML = `
      <form>
        <text-field></text-field>
        <input type="password" name="password">
      </form>`
    const shadow = document
      .querySelector("text-field")
      ?.attachShadow({ mode: "open" })
    if (!shadow) throw new Error("No shadow root")
    shadow.innerHTML = `<input name="username">`
    expect(fillTargets(field("password"))).toEqual({
      username: field("username", shadow),
      password: field("password"),
    })
  })
})

describe("a checkout form", () => {
  it("is not taken for a login", () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email" autocomplete="shipping email">
        <input type="tel" name="phone" autocomplete="billing tel">
        <input name="name" autocomplete="cc-name">
        <input name="card" autocomplete="cc-number">
      </form>`
    expect(scan()).toEqual({
      login: [],
      registration: [],
      newPassword: [],
      code: [],
    })
  })

  it("does not offer logins on a phone or email field among fields for other data", () => {
    document.body.innerHTML = `
      <form>
        <input type="tel" name="phone" autocomplete="tel">
        <input name="street" autocomplete="street-address">
      </form>
      <form>
        <input name="first-name">
        <input name="last-name">
        <input name="company">
        <input type="email" name="email">
        <input type="tel" name="mobile">
      </form>`
    expect(scan().login).toEqual([])
  })

  it("does not take a card's security code or a name for a login, even in password fields", () => {
    document.body.innerHTML = `
      <form>
        <input name="lastName" autocomplete="cc-family-name">
        <input name="month" autocomplete="cc-exp-month">
        <input type="password" name="cvv" autocomplete="cc-csc">
      </form>`
    expect(scan()).toEqual({
      login: [],
      registration: [],
      newPassword: [],
      code: [],
    })
  })

  it("offers logins on a lone phone field only when its form has a button to sign in", () => {
    document.body.innerHTML = `
      <form>
        <input type="tel" name="delivery-phone" placeholder="Phone number">
        <button>Continue to payment</button>
      </form>
      <form>
        <input type="tel" name="mobile" placeholder="手机号">
        <button type="button">获取验证码</button>
        <button>登录</button>
      </form>`
    expect(names(scan().login)).toEqual(new Set(["mobile"]))
  })

  it("judges a lone phone field outside a form by the buttons beside it", () => {
    document.body.innerHTML = `
      <section>
        <div><input type="tel" name="shipping-phone" placeholder="Phone"></div>
        <div><button type="button">Place order</button></div>
      </section>
      <section>
        <div><input type="tel" name="mobile" placeholder="Mobile number"></div>
        <div><div role="button">Sign in</div></div>
      </section>`
    expect(names(scan().login)).toEqual(new Set(["mobile"]))
  })
})

describe("a form with other secrets in password fields", () => {
  it("takes neither security answers nor one-character boxes for passwords", () => {
    document.body.innerHTML = `
      <form>
        <input name="email">
        <input type="password" name="password">
        <input type="password" name="securityAnswer">
        <input type="password" name="answerAgain">
      </form>
      <form>
        <input type="password" name="pin-1" maxlength="1">
        <input type="password" name="pin-2" maxlength="1">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["email", "password"]))
    expect(scan().newPassword).toEqual([])
  })

  it("takes a password called PIN for the login's", () => {
    document.body.innerHTML = `
      <form>
        <input name="account">
        <input type="password" name="pin">
      </form>`
    expect(names(scan().login)).toEqual(new Set(["account", "pin"]))
  })

  it("passes over a last name between the member number and the password", () => {
    document.body.innerHTML = `
      <form>
        <input name="memberId" aria-label="Membership number">
        <input name="lastName">
        <input type="password" name="password">
      </form>`
    expect(fillTargets(field("password")).username).toBe(field("memberId"))
  })

  it("signs in with a card number or a code before the password, but not with one alone", () => {
    document.body.innerHTML = `
      <form>
        <input name="cardNumber" aria-label="Card number">
        <input type="password" name="password">
      </form>
      <form>
        <input name="login" placeholder="Person code">
        <input type="password" name="pass">
      </form>
      <form>
        <input name="accountCode">
      </form>`
    expect(names(scan().login)).toEqual(
      new Set(["cardNumber", "password", "login", "pass"]),
    )
  })
})

describe("a login's custom fields", () => {
  it("go into the fields of the same name in the form, ignoring case", () => {
    document.body.innerHTML = `
      <form>
        <input name="username">
        <input type="password" name="password">
        <label>Team <input name="team-field"></label>
        <input type="checkbox" name="sso" aria-label="SSO enforced">
      </form>`
    fillCustomFields(
      field("password"),
      [
        { name: "team", text: "Platform" },
        { name: "SSO Enforced", checked: true },
        { name: "password", text: "not for the password field" },
      ],
      [field("username"), field("password")],
    )
    expect(field("team-field").value).toBe("Platform")
    expect(field("sso").checked).toBe(true)
    expect(field("password").value).toBe("")
  })
})

describe("registration suggestions", () => {
  it("finds separate username and email inputs and reads the password requirements", () => {
    document.body.innerHTML = `<form><input name="username"><input type="email" name="mail">
    <input name="new_password" type="password" aria-describedby="policy" autocomplete="new-password">
    <input name="confirmation" type="password" autocomplete="new-password">
    <p id="policy">长度为8~14个字符，必须包含大写字母和数字，不能包含特殊字符</p></form>`
    const passwords = scan().newPassword
    const request = () => registrationRules(field("new_password"), passwords)
    expect(request()).toMatchObject({
      passwordState: "empty",
      hints: { min: 8, max: 14, upper: true, digits: true, alphanumeric: true },
    })
    expect(names(scan().registration)).toEqual(new Set(["username", "mail"]))
    expect(
      registrationRules(field("confirmation"), passwords).passwordState,
    ).toBeUndefined()
  })
  it("leaves profile, phone, code, confirmation and login fields alone", () => {
    document.body.innerHTML = `<form>
      <input name="firstName" autocomplete="given-name">
      <input type="tel" autocomplete="tel">
      <input name="email_code" autocomplete="one-time-code">
      <input name="confirm_email" type="email">
      <label>用户名<input name="handle"></label>
      <input type="password" autocomplete="new-password"></form>
      <form><input name="username"><input type="password" autocomplete="current-password"></form>`
    expect(names(scan().registration)).toEqual(new Set(["handle"]))
  })
  it("reads a simple alphanumeric pattern but leaves optional symbols and arbitrary patterns alone", () => {
    document.body.innerHTML =
      '<form><input type=password name=new_password autocomplete=new-password title="No special characters required"></form>'
    const input = field("new_password")
    const hints = () => registrationRules(input, [input]).hints
    expect(hints()).toBeUndefined()
    input.pattern = "(a+)+$"
    expect(hints()).toBeUndefined()
    input.pattern = "[A-Za-z0-9]{10,16}"
    expect(hints()).toMatchObject({ min: 10, max: 16, alphanumeric: true })
  })
  it("rejects change-password forms and ignores optional advice", () => {
    document.body.innerHTML = `<form><input type=email><input type=email>
    <input type=password name=new_password autocomplete=new-password title="Must contain letters or numbers">
    <button>Sign up</button><p>No symbols</p></form>`
    const request = () =>
      registrationRules(field("new_password"), scan().newPassword)
    expect(request().hints).toBeUndefined()
    document.querySelector("input")?.remove()
    document
      .querySelector("form")
      ?.insertAdjacentHTML(
        "afterbegin",
        "<input type=password autocomplete=current-password>",
      )
    expect(scan().registration).toEqual([])
  })
})

it.each(["Password cannot contain #$%", "密码不能包含：#$%"])(
  "avoids an explicit list of prohibited symbols in %s",
  (title) => {
    const input = document.createElement("input")
    input.title = title
    const restrictions = fieldRulesFrom({ hints: passwordHints(input) })
    expect(restrictions?.hints?.excluded).toBe("#$%")
    const limits = passwordLimitsFor("example.test", restrictions)
    for (let i = 0; i < 20; i++) {
      const generated = generatePassword(
        { ...defaultGeneratorOptions, symbolSet: "#$%!", minimumSymbols: 2 },
        limits,
      )
      expect(generated).not.toMatch(/[#$%]/)
      expect(generated).toContain("!")
    }
  },
)
