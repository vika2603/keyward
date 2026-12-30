import type { ContentMessage as Message } from "@/background/api"
import type { FillFeedback } from "@/background/api/content"
import type { FieldRules } from "@/lib/password-rules"
import { deepActiveElement } from "./deep-dom"
import {
  FieldIndex,
  fieldRulesOf,
  fillTargets,
  newPasswordTargets,
  registrationKind,
} from "./field-finder"
import type { FieldTracker } from "./field-tracker"
import { isFillable, isOccluded } from "./field-visibility"
import {
  fillCodeField,
  fillCustomFields,
  leavesFieldEmpty,
  setFieldValue,
  submitFor,
} from "./fill-dom"
import type { InlineMenu } from "./overlays"

/** A field that may anchor a fill, and the check it must pass; without a check it is taken as it is. */
type Candidate = readonly [
  field: HTMLInputElement | null | undefined,
  accepts?: (field: HTMLInputElement) => boolean,
]

/** The first candidate, in order of preference, that is set and passes its check. */
function resolveAnchor(
  candidates: readonly Candidate[],
): HTMLInputElement | null {
  for (const [field, accepts] of candidates)
    if (field && (!accepts || accepts(field))) return field
  return null
}

function focusedInput(): HTMLInputElement | null {
  const focused = deepActiveElement()
  return focused instanceof HTMLInputElement ? focused : null
}

/** Whether the current frame is sandboxed, where autofilling secrets is refused. */
export function isSandboxedFrame(): boolean {
  if (location.origin === "null") return true
  try {
    return window.frameElement?.hasAttribute("sandbox") === true
  } catch {
    // Accessing frameElement throws in a cross-origin iframe, which is not necessarily sandboxed.
    return false
  }
}

/**
 * Fills what the background sends after the user picked it in a menu. Each fill goes into the
 * form of an anchor field: the menu's field, the focused field, the field the menu was last opened
 * for, or a field the page offers, as each fill's rules allow.
 */
export class FillHandlers {
  private fillingNow = false

  constructor(
    private readonly menu: InlineMenu,
    private readonly fields: FieldTracker,
    /** The field the menu was last opened for. */
    private readonly lastMenuField: () => HTMLInputElement | null,
    private readonly isOwnNode?: (node: Node) => boolean,
  ) {}

  /** Whether a fill is moving the focus between fields, which must not reopen the menu. */
  get filling(): boolean {
    return this.fillingNow
  }

  canFillField(field: HTMLInputElement): boolean {
    return isFillable(field) && !isOccluded(field, this.isOwnNode)
  }

  /** The field whose form a login goes into now. */
  private loginAnchor(): HTMLInputElement | null {
    const index = new FieldIndex()
    return resolveAnchor([
      [this.menu.openFor],
      [focusedInput(), (field) => this.fields.isLogin(field)],
      [this.lastMenuField(), (field) => field.isConnected],
      [this.fields.login.find((field) => index.isEffectivePassword(field))],
      [this.fields.login[0]],
    ])
  }

  /**
   * Whether a `fill` would find a password field now. The background asks before it reads a
   * password the user must confirm, which a form with only a username field has no use for. A
   * field something covers counts: the menu, open while this is asked, may be what covers it.
   */
  fillsPassword(): boolean {
    return this.passwordToFill() !== null
  }

  /** The password field a `fill` would find now. */
  passwordToFill(): HTMLInputElement | null {
    if (isSandboxedFrame()) return null
    const anchor = this.loginAnchor()
    return anchor && fillTargets(anchor).password
  }

  fill(message: Message<"fill">, feedback?: FillFeedback): boolean {
    const decline = (reason: NonNullable<FillFeedback["fillOutcome"]>) => {
      if (feedback) feedback.fillOutcome = reason
      return false
    }
    // The background checked the login against this origin; the frame may have navigated since.
    if (isSandboxedFrame()) return decline("sandboxed")
    if (location.origin !== message.origin) return decline("originChanged")
    const anchor = this.loginAnchor()
    this.menu.close()
    if (!anchor) return decline("noAnchor")
    const { username, password } = fillTargets(anchor)
    const safeUsername =
      username && this.canFillField(username) ? username : null
    const safePassword =
      password && this.canFillField(password) ? password : null
    if (!safeUsername && !safePassword)
      return decline(username || password ? "blocked" : "noTargets")
    const filledFields = [safeUsername, safePassword].filter(
      (field) => field !== null,
    )
    this.whileFilling(() => {
      // Custom fields go first, so the focus ends on the login's own fields as typing would leave it.
      fillCustomFields(anchor, message.fields, filledFields)
      if (
        safeUsername &&
        message.username &&
        safeUsername.value !== message.username
      )
        setFieldValue(safeUsername, message.username)
      if (
        safePassword &&
        message.password &&
        safePassword.value !== message.password
      )
        setFieldValue(safePassword, message.password)
    })
    // A login without a password leaves a form that asks for one to the user, and so does a form
    // with a field still empty, such as a captcha or a code.
    const complete = Boolean(message.password) || !safePassword
    const submitField = safePassword ?? safeUsername
    if (message.autoSubmit && submitField) {
      if (!complete) {
        if (feedback) feedback.fillOutcome = "missingPassword"
      } else if (leavesFieldEmpty(submitField)) {
        if (feedback) feedback.fillOutcome = "emptyFields"
      } else {
        submitFor(submitField)
        if (feedback) feedback.fillOutcome = "submitAttempted"
      }
    }
    if (
      !(safeUsername && message.username) &&
      !(safePassword && message.password)
    )
      return decline("noValue")
    if (feedback && password && !safePassword && message.password)
      feedback.fillOutcome = "passwordUnavailable"
    return true
  }

  /** Returns whether a field got the code; null for a fill the user or the page has since left. */
  fillCode(message: Message<"fillCode">): boolean | null {
    const { token } = message
    const chosenFor = token ? this.menu.fieldAwaitingFill(token) : null
    if (token && !chosenFor) return null
    if (isSandboxedFrame() || location.origin !== message.origin) return null
    const index = new FieldIndex()
    const isCode = (field: HTMLInputElement) => {
      const role = index.role(field)
      return this.fields.isCode(field) && (!role || role === "code")
    }
    // A code chosen in a menu goes into its field alone, as the user may have moved on to another.
    const anchor = resolveAnchor(
      chosenFor
        ? [[chosenFor, isCode]]
        : [
            [this.menu.openFor, isCode],
            [focusedInput(), isCode],
            [
              this.lastMenuField(),
              (field) => field.isConnected && isCode(field),
            ],
            [this.fields.code[0], isCode],
          ],
    )
    this.menu.close()
    if (!anchor || !this.canFillField(anchor)) return false
    this.whileFilling(() => fillCodeField(anchor, message.code))
    return true
  }

  fillRegistrationField(message: Message<"fillRegistrationField">): boolean {
    const anchor = this.menu.openFor
    if (
      !anchor ||
      isSandboxedFrame() ||
      location.origin !== message.origin ||
      !this.menu.matches(message.token) ||
      !this.fields.isRegistration(anchor) ||
      !this.canFillField(anchor) ||
      !this.menu.registrationUnchanged
    )
      return false
    const index = new FieldIndex()
    if (registrationKind(anchor, index) !== message.field || !anchor.form)
      return false
    const passwords = index
      .inputs(anchor.form)
      .filter((field) => index.isEffectivePassword(field))
    if (
      !passwords.length ||
      passwords.some((field) => !index.isNewPassword(field))
    )
      return false
    if (message.value === undefined) return true
    const value = message.value
    if (!value || (anchor.maxLength >= 0 && value.length > anchor.maxLength))
      return false
    this.menu.close()
    this.whileFilling(() => setFieldValue(anchor, value))
    return anchor.value === value
  }

  /**
   * Fills a generated password: from the in-page menu into its new-password field and the
   * confirmation beside it. From the right-click menu the right-clicked field has the focus; a
   * password field there gets the password even when it does not look new, as it was chosen, and
   * another field, such as a sign-up form's email, passes it to its form's new-password fields.
   * Returns whether any field got it.
   */
  fillNew(message: Message<"fillNew">): boolean {
    if (message.token && !this.menu.matches(message.token)) return false
    if (isSandboxedFrame() || location.origin !== message.origin) return false
    const candidates = this.targetsForNewPassword()
    this.menu.close()
    const targets = candidates.filter((field) => this.canFillField(field))
    this.whileFilling(() => {
      for (const field of targets) setFieldValue(field, message.password)
    })
    return targets.length > 0
  }

  /** What the fields `fillNew` would fill now set for a password; null when there are none. */
  newPasswordRules(): FieldRules | null {
    const targets = this.targetsForNewPassword()
    return targets.length ? fieldRulesOf(targets) : null
  }

  /** The fields a generated password goes into now, as `fillNew` describes. */
  private targetsForNewPassword(): HTMLInputElement[] {
    const isNewPassword = (field: HTMLInputElement) =>
      this.fields.isNewPassword(field)
    const anchor = resolveAnchor([
      [this.menu.openFor, isNewPassword],
      [focusedInput()],
      [
        this.lastMenuField(),
        (field) => field.isConnected && isNewPassword(field),
      ],
    ])
    if (!anchor) return []
    const index = new FieldIndex()
    if (index.role(anchor) === "unknown") return []
    return index.isEffectivePassword(anchor) && !isNewPassword(anchor)
      ? [anchor]
      : newPasswordTargets(anchor, this.fields.newPassword).filter(
          (field) =>
            index.isEffectivePassword(field) && index.isNewPassword(field),
        )
  }

  fillField(input: HTMLInputElement, message: Message<"fillField">) {
    this.whileFilling(() => {
      if (message.kind === "code") fillCodeField(input, message.value)
      else setFieldValue(input, message.value)
    })
  }

  private whileFilling(fill: () => void): void {
    this.fillingNow = true
    try {
      fill()
    } finally {
      this.fillingNow = false
    }
  }
}
