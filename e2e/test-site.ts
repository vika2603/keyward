import http from "node:http"
import { listenOnLoopback } from "./local-server"

/** Longer than Keyward waits for a login request to start before it offers to save. */
export const SLOW_REPLY_MS = 2500

export interface TestSiteServer {
  origin: string
  close: () => Promise<void>
}

const LOGIN_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Login</title></head>
  <body>
    <form id="login-form" method="post" action="/api/login-ok">
      <label for="username">Username</label>
      <input id="username" name="username" type="email" autocomplete="username" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" />
      <label for="company-code">Company Code</label>
      <input id="company-code" name="company-code" type="text" />
      <button id="submit-ok" type="submit">Sign in</button>
    </form>
    <form id="fail-form" method="post" action="/api/login-fail">
      <label for="fail-user">Fail Username</label>
      <input id="fail-user" name="username" type="text" autocomplete="username" />
      <label for="fail-pass">Fail Password</label>
      <input id="fail-pass" name="password" type="password" autocomplete="current-password" />
      <button id="submit-fail" type="submit">Fail Sign in</button>
    </form>
    <script>
      document.getElementById("login-form").addEventListener("submit", async (event) => {
        event.preventDefault()
        await fetch("/api/login-ok", { method: "POST", body: JSON.stringify({ ok: true }) })
      })
      document.getElementById("fail-form").addEventListener("submit", async (event) => {
        event.preventDefault()
        await fetch("/api/login-fail", { method: "POST", body: JSON.stringify({ ok: false }) })
      })
    </script>
  </body>
</html>`

const SIGNUP_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Signup</title></head>
  <body>
    <form id="signup-form" method="post" action="/api/signup-ok">
      <label for="signup-user">Email</label>
      <input id="signup-user" name="email" type="email" autocomplete="username" />
      <label for="new-pass">New password</label>
      <input id="new-pass" name="new_password" type="password" autocomplete="new-password" />
      <label for="confirm-pass">Confirm password</label>
      <input id="confirm-pass" name="confirm_password" type="password" autocomplete="new-password" />
      <button id="submit-signup" type="submit">Create account</button>
    </form>
    <script>
      document.getElementById("signup-form").addEventListener("submit", async (event) => {
        event.preventDefault()
        await fetch("/api/signup-ok", { method: "POST", body: JSON.stringify({ created: true }) })
      })
    </script>
  </body>
</html>`

const CHANGE_PASSWORD_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Change Password</title></head>
  <body>
    <form id="change-pw-form" method="post" action="/api/change-password-ok">
      <label for="cp-user">Username</label>
      <input id="cp-user" name="username" type="email" autocomplete="username" />
      <label for="cp-current">Current password</label>
      <input id="cp-current" name="current_password" type="password" autocomplete="current-password" />
      <label for="cp-new">New password</label>
      <input id="cp-new" name="new_password" type="password" autocomplete="new-password" />
      <label for="cp-confirm">Confirm new password</label>
      <input id="cp-confirm" name="confirm_password" type="password" autocomplete="new-password" />
      <button id="submit-change-pw" type="submit">Update password</button>
    </form>
    <script>
      document.getElementById("change-pw-form").addEventListener("submit", async (event) => {
        event.preventDefault()
        await fetch("/api/change-password-ok", { method: "POST", body: JSON.stringify({ ok: true }) })
      })
    </script>
  </body>
</html>`

const OTP_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E 2FA</title></head>
  <body>
    <form id="otp-form">
      <label for="otp-code">Verification code</label>
      <input id="otp-code" name="totp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" />
      <button type="submit">Verify</button>
    </form>
  </body>
</html>`

const SHADOW_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Shadow DOM</title></head>
  <body>
    <login-widget id="widget"></login-widget>
    <script>
      class LoginWidget extends HTMLElement {
        connectedCallback() {
          const root = this.attachShadow({ mode: "open" })
          root.innerHTML = \`
            <form id="shadow-form">
              <label for="shadow-user">Username</label>
              <input id="shadow-user" name="username" type="email" autocomplete="username" />
              <label for="shadow-pass">Password</label>
              <input id="shadow-pass" name="password" type="password" autocomplete="current-password" />
              <button type="submit">Log in</button>
            </form>
          \`
        }
      }
      customElements.define("login-widget", LoginWidget)
    </script>
  </body>
</html>`

const PASSKEY_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Passkey</title></head>
  <body>
    <form id="passkey-form">
      <label for="pk-user">Username</label>
      <input id="pk-user" name="username" type="text" autocomplete="username webauthn" />
      <label for="pk-pass">Password</label>
      <input id="pk-pass" name="password" type="password" autocomplete="current-password" />
      <button type="submit">Sign in</button>
    </form>
    <script>
      window.__passkeyResult = null
      window.__passkeyError = null
      window.__startConditional = () => {
        const challenge = new Uint8Array([11, 22, 33, 44, 55, 66, 77, 88])
        navigator.credentials.get({
          mediation: "conditional",
          publicKey: {
            rpId: "localhost",
            challenge,
            userVerification: "preferred",
          },
        }).then(
          (credential) => {
            window.__passkeyResult = credential ? credential.toJSON() : null
          },
          (error) => {
            window.__passkeyError = error ? String(error.name || error) : "unknown"
          },
        )
      }
      if (!new URLSearchParams(location.search).has("noConditional")) {
        window.__startConditional()
      }
    </script>
  </body>
</html>`

const MODAL_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Modals</title></head>
  <body>
    <button id="open-native-dialog" type="button">Open Native Dialog</button>
    <dialog id="native-dialog">
      <form id="dialog-login-form">
        <input id="dialog-user" name="username" type="email" autocomplete="username" />
        <input id="dialog-pass" name="password" type="password" autocomplete="current-password" />
        <button type="submit">Sign in</button>
      </form>
    </dialog>

    <div id="aria-modal" role="dialog" aria-modal="true" style="display:none; position:fixed; inset:40px; background:#fff; padding:24px; border:1px solid #ccc;">
      <form id="aria-signup-form">
        <input id="aria-email" type="text" placeholder="Email" readonly />
        <input id="aria-pass" type="password" autocomplete="new-password" placeholder="Password" />
      </form>
      <div id="live-ticker">0</div>
    </div>
    <button id="open-aria-modal" type="button">Open ARIA Modal</button>

    <script>
      document.getElementById("open-native-dialog").addEventListener("click", () => {
        document.getElementById("native-dialog").showModal()
      })
      const ariaModal = document.getElementById("aria-modal")
      const ariaEmail = document.getElementById("aria-email")
      ariaEmail.addEventListener("focus", () => ariaEmail.removeAttribute("readonly"))
      document.getElementById("open-aria-modal").addEventListener("click", () => {
        ariaModal.style.display = "block"
        // Simulate a modal focus trap that pulls focus back inside when focus leaves the modal subtree.
        document.addEventListener("focusin", (event) => {
          if (ariaModal.style.display === "block" && !ariaModal.contains(event.target)) {
            ariaEmail.focus()
          }
        })
        let tick = 0
        setInterval(() => {
          document.getElementById("live-ticker").textContent = String(++tick)
        }, 120)
      })
    </script>
  </body>
</html>`

/** A form with only a username and a password, which Keyward may submit after filling it. */
const SIGN_IN_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Sign In</title></head>
  <body>
    <form id="sign-in-form">
      <label for="sign-in-user">Username</label>
      <input id="sign-in-user" name="username" type="email" autocomplete="username" />
      <label for="sign-in-pass">Password</label>
      <input id="sign-in-pass" name="password" type="password" autocomplete="current-password" />
      <button id="submit-sign-in" type="submit">Sign in</button>
    </form>
    <p id="sign-in-status"></p>
    <script>
      document.getElementById("sign-in-form").addEventListener("submit", (event) => {
        event.preventDefault()
        document.getElementById("sign-in-status").textContent = "Submitted"
      })
    </script>
  </body>
</html>`

/**
 * A sign-in that asks for the user name first. Its password field is in the form from the start,
 * hidden until the next step, as on sites that keep both steps on one page.
 */
const TWO_STEP_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Two-Step Sign In</title></head>
  <body>
    <form id="two-step-form">
      <div id="two-step-user-step">
        <label for="two-step-user">Email</label>
        <input id="two-step-user" name="identifier" type="email" autocomplete="username" />
      </div>
      <div id="two-step-pass-step" hidden>
        <label for="two-step-pass">Password</label>
        <input id="two-step-pass" name="password" type="password" autocomplete="current-password" />
      </div>
      <button id="two-step-next" type="submit">Next</button>
    </form>
    <script>
      document.getElementById("two-step-form").addEventListener("submit", (event) => {
        event.preventDefault()
        document.getElementById("two-step-user-step").hidden = true
        document.getElementById("two-step-pass-step").hidden = false
      })
    </script>
  </body>
</html>`

/** The passwords the server-rendered sign-in accepts, by how it answers each. */
export const SERVER_SIGN_IN_PASSWORDS = {
  /** With a redirect to a page whose picture never arrives, so that it never finishes loading. */
  redirect: "Redirect-Pass!2026",
  /** With the sign-in page again, whose script leads on to that page. */
  script: "Script-Pass!2026",
  /** With settings at the same address, among them a password the site keeps. */
  settings: "Settings-Pass!2026",
}

/** A sign-in the server renders; it answers a wrong password with the form again and status 200. */
const serverSignInHtml = (note: string) => `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Server Sign In</title></head>
  <body>
    ${note}
    <form method="post" action="/server-sign-in">
      <label for="server-user">Username</label>
      <input id="server-user" name="username" type="email" autocomplete="username" />
      <label for="server-pass">Password</label>
      <input id="server-pass" name="password" type="password" autocomplete="current-password" />
      <button id="submit-server" type="submit">Sign in</button>
    </form>
  </body>
</html>`

const SERVER_SETTINGS_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Server Settings</title></head>
  <body>
    <form>
      <label for="network">Network</label>
      <input id="network" name="network" value="home" />
      <label for="wifi-pass">Wi-Fi password</label>
      <input id="wifi-pass" name="wifi" type="password" value="Wifi-Pass!2026" />
      <button type="submit">Apply</button>
    </form>
  </body>
</html>`

const SERVER_HOME_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Server Home</title></head>
  <body><h1>Welcome</h1><img src="/never-arrives.png" alt=""></body>
</html>`

/** The sign-in form in a frame from 127.0.0.1, another site than the page's localhost. */
const FRAMED_SIGN_IN_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Keyward E2E Framed Sign In</title></head>
  <body>
    <iframe id="sign-in-frame" title="Sign in" width="480" height="240"></iframe>
    <script>
      document.getElementById("sign-in-frame").src = "http://127.0.0.1:" + location.port + "/sign-in"
    </script>
  </body>
</html>`

const PAGES: Record<string, string> = {
  "/login": LOGIN_HTML,
  "/sign-in": SIGN_IN_HTML,
  "/two-step": TWO_STEP_HTML,
  "/framed-sign-in": FRAMED_SIGN_IN_HTML,
  "/signup": SIGNUP_HTML,
  "/change-password": CHANGE_PASSWORD_HTML,
  "/otp": OTP_HTML,
  "/shadow": SHADOW_HTML,
  "/passkey": PASSKEY_HTML,
  "/modal": MODAL_HTML,
  "/server-home": SERVER_HOME_HTML,
}

/** Answers the server-rendered sign-in as `SERVER_SIGN_IN_PASSWORDS` says, else with the form. */
async function answerServerSignIn(
  request: http.IncomingMessage,
  response: http.ServerResponse,
): Promise<void> {
  let body = ""
  for await (const chunk of request) body += chunk
  const password = new URLSearchParams(body).get("password")
  if (password === SERVER_SIGN_IN_PASSWORDS.redirect) {
    response.writeHead(302, { Location: "/server-home" })
    response.end()
    return
  }
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
  if (password === SERVER_SIGN_IN_PASSWORDS.settings)
    response.end(SERVER_SETTINGS_HTML)
  else if (password === SERVER_SIGN_IN_PASSWORDS.script)
    response.end(
      serverSignInHtml(
        `<script>setTimeout(() => location.assign("/server-home"), 500)</script>`,
      ),
    )
  else if (request.method === "POST")
    response.end(
      serverSignInHtml('<p id="refused">Wrong username or password</p>'),
    )
  else response.end(serverSignInHtml(""))
}

/** Starts a local HTTP test site served on `http://localhost:<port>` (secure context in Chrome). */
export async function startTestSite(): Promise<TestSiteServer> {
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname
    const html = PAGES[pathname]
    if (html) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      response.end(html)
      return
    }
    if (pathname === "/server-sign-in") {
      void answerServerSignIn(request, response)
      return
    }
    if (pathname === "/never-arrives.png") return
    if (pathname === "/basic-auth") {
      const auth = request.headers.authorization
      if (auth?.startsWith("Basic ")) {
        const decoded = Buffer.from(auth.slice(6), "base64").toString("utf8")
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        response.end(
          `<html><body><pre id="auth-ok">${decoded}</pre></body></html>`,
        )
        return
      }
      response.writeHead(401, {
        "WWW-Authenticate": 'Basic realm="Keyward Router"',
      })
      response.end("Unauthorized")
      return
    }
    if (
      pathname === "/api/login-ok" ||
      pathname === "/api/signup-ok" ||
      pathname === "/api/change-password-ok"
    ) {
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify({ ok: true }))
      return
    }
    if (pathname === "/api/login-fail" || pathname === "/api/login-fail-slow") {
      const delayMs = pathname.endsWith("slow") ? SLOW_REPLY_MS : 0
      setTimeout(() => {
        response.writeHead(401, { "Content-Type": "application/json" })
        response.end(JSON.stringify({ error: "Invalid credentials" }))
      }, delayMs)
      return
    }
    response.writeHead(404)
    response.end("Not Found")
  })

  const port = await listenOnLoopback(server)
  return {
    origin: `http://localhost:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
