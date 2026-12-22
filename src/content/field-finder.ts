/** Finding the login, new-password and one-time code fields of a page, and the fields beside them. */

import type { FieldRole } from "@/lib/field-roles"
import type { FieldRules } from "@/lib/password-rules"
import { composedParent, deepInputs, formOf, scopeOf } from "./deep-dom"
import {
  hasAutocomplete,
  hasPasswordType,
  hintWords,
  isCodeField,
  isDecoyField,
  isPasswordField,
  isTextField,
  looksLikeUsername,
  marksNewPassword,
  marksOtherData,
  mayTakeCodeCharacter,
  NAME_PART_HINT,
  namesConfirmation,
  namesCurrentPassword,
  namesLoginIdentifier,
  namesNewPassword,
  preferredUsername,
  suggestsOnlyPhone,
} from "./field-hints"
import { userRole, withRoleScan } from "./field-roles"
import {
  BUTTONS,
  buttonGroupOf,
  buttonSignals,
  controlLabels,
  explicitlySignsIn,
  namedSignUpForm,
  pagePoints,
  requirementPoints,
  SIGN_IN_LABEL,
  textUpTo,
} from "./form-kind"
import { passwordHints } from "./password-hints"
import {
  type ActiveSiteFixes,
  documentFixes,
  fieldOverrides,
  forcedBoundaryOf,
  forcedFormKind,
  ignoredBySite,
} from "./site-fixes"

/** Elements smaller than this, in CSS pixels, either way are taken as hidden. */
export const MIN_VISIBLE_SIZE = 8
/** Elements at or below this opacity are taken as hidden. */
const MAX_HIDDEN_OPACITY = 0.05
/** A link sign-in forms have and sign-up forms do not. */
const FORGOT_PASSWORD_HINT = /\bforgot\b|忘记密码|忘記密碼|找回密码|找回密碼/i
/** Text beyond this length belongs to more of the page than a form and its own links. */
const SURROUNDING_TEXT_MAX = 2000
/** Input types that take typed text, counted to tell a login step from a longer form. */
const TYPED_TYPES = new Set(["text", "email", "tel", "number", "search", "url"])
/**
 * The most typed fields a login step has beside its username field, and the most a sign-in form
 * has beside its password; each one more is a point for a sign-up.
 */
const MAX_FIELDS_BESIDE_USERNAME = 3
/** More points than a sign-up button alone gives, which a form needs to overrule a page's mark. */
const CLEAR_SIGN_UP_POINTS = 3
/** The widest a box for one character of a code is drawn, relative to its height. */
const MAX_BOX_ASPECT_RATIO = 1.5
/** Authenticator codes run from five characters, as Steam's, to eight. */
const MIN_CODE_BOXES = 5
const MAX_CODE_BOXES = 8

/** Zero-area clip-path shapes pages or clickjackers use to hide inputs while keeping layout size. */
const ZERO_CLIP_PATH =
  /^inset\(\s*(?:50%|100%)(?:\s|\)|$)|^circle\(\s*0(?:px|%|em|rem)?(?:\s|\)|$)|^ellipse\(\s*0(?:px|%|em|rem)?(?:\s|\)|$)|^polygon\(\s*0(?:px|%)?\s+0(?:px|%)?(?:\s*,\s*0(?:px|%)?\s+0(?:px|%)?)*\s*\)/i
const ZERO_LEGACY_CLIP =
  /^rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)$/i

function isClippedOut(
  element: HTMLElement,
  style: CSSStyleDeclaration,
): boolean {
  const clipPath =
    style.clipPath ||
    style.getPropertyValue("clip-path") ||
    element.style.clipPath
  if (clipPath && clipPath !== "none" && ZERO_CLIP_PATH.test(clipPath.trim()))
    return true
  const clip =
    style.clip || style.getPropertyValue("clip") || element.style.clip
  return Boolean(clip && clip !== "auto" && ZERO_LEGACY_CLIP.test(clip.trim()))
}

function hasHiddenOpacity(style: CSSStyleDeclaration): boolean {
  if (style.opacity === "") return false
  const value = Number(style.opacity)
  return !(value > MAX_HIDDEN_OPACITY)
}

/** Whether a box with `style` leaves the flow, which can take it out of an ancestor's overflow clip. */
function isOutOfFlow(style: CSSStyleDeclaration): boolean {
  return style.position === "absolute" || style.position === "fixed"
}

function clipsOverflow(overflow: string): boolean {
  return overflow === "hidden" || overflow === "clip"
}

/**
 * Whether `ancestor` clips its content to a box too thin to show any of it, as a sign-in step
 * shut to no height does with the password field it reveals later. The box's own size decides, not
 * where the content lies in it, so a field scrolled out of a container still counts as shown.
 */
function clipsContentAway(
  ancestor: HTMLElement,
  style: CSSStyleDeclaration,
): boolean {
  const clipsX = clipsOverflow(style.overflowX)
  const clipsY = clipsOverflow(style.overflowY)
  if (!clipsX && !clipsY) return false
  const box = ancestor.getBoundingClientRect()
  return (
    (clipsX && box.width < MIN_VISIBLE_SIZE) ||
    (clipsY && box.height < MIN_VISIBLE_SIZE)
  )
}

/** Whether an ancestor's `style` hides everything in it; `clipReaches` says if its overflow clip applies. */
function hidesContent(
  ancestor: HTMLElement,
  style: CSSStyleDeclaration,
  clipReaches: boolean,
): boolean {
  return (
    style.display === "none" ||
    hasHiddenOpacity(style) ||
    isClippedOut(ancestor, style) ||
    (clipReaches && clipsContentAway(ancestor, style))
  )
}

export function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected) return false
  const rect = element.getBoundingClientRect()
  if (rect.width < MIN_VISIBLE_SIZE || rect.height < MIN_VISIBLE_SIZE)
    return false
  const style = getComputedStyle(element)
  if (
    style.visibility === "hidden" ||
    style.visibility === "collapse" ||
    style.display === "none" ||
    hasHiddenOpacity(style) ||
    isClippedOut(element, style)
  )
    return false
  // Past an out-of-flow box, an ancestor's clip may not reach the element, so it is not judged.
  let clipReaches = !isOutOfFlow(style)
  for (
    let ancestor = composedParent(element);
    ancestor && ancestor !== element.ownerDocument.documentElement;
    ancestor = composedParent(ancestor)
  ) {
    if (!(ancestor instanceof HTMLElement)) continue
    const ancestorStyle = getComputedStyle(ancestor)
    // The body's overflow usually goes to the viewport, as when a page locks scrolling.
    const clipApplies = clipReaches && ancestor !== element.ownerDocument.body
    if (hidesContent(ancestor, ancestorStyle, clipApplies)) return false
    if (isOutOfFlow(ancestorStyle)) clipReaches = false
  }
  return true
}

/**
 * Whether another page element covers the center of `element` in the viewport (e.g. a modal
 * backdrop or clickjacking overlay). Returns false when off-screen or when the runtime has no
 * layout hit-testing.
 */
export function isOccluded(
  element: HTMLElement,
  isOwnNode?: (node: Node) => boolean,
): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width < MIN_VISIBLE_SIZE || rect.height < MIN_VISIBLE_SIZE)
    return true
  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  if (
    centerX < 0 ||
    centerY < 0 ||
    centerX > window.innerWidth ||
    centerY > window.innerHeight
  )
    return false
  const root = element.getRootNode() as Partial<DocumentOrShadowRoot>
  if (typeof root.elementFromPoint !== "function") return false
  const hit = root.elementFromPoint(centerX, centerY)
  if (!hit) return false
  if (hit === element || element.contains(hit)) return false
  if (isOwnNode?.(hit)) return false
  if (
    element instanceof HTMLInputElement &&
    [...(element.labels ?? [])].some(
      (label) => label === hit || label.contains(hit),
    )
  )
    return false
  return true
}

/** Whether the user could type into the field now. Hidden inputs are left out before any layout read. */
export function isFillable(input: HTMLInputElement): boolean {
  return (
    input.type !== "hidden" &&
    !input.disabled &&
    !input.matches(":disabled") &&
    !input.readOnly &&
    !isDecoyField(input) &&
    isVisible(input)
  )
}

/**
 * Whether a forgot-password link sits around a password field, with no other password field closer:
 * the field is a sign-in form's, though the page may mark it `new-password` to keep the browser's
 * own autofill away. The link is often outside the `<form>`, so the search climbs past it.
 */
function nearForgotPassword(
  password: HTMLInputElement,
  index: FieldIndex,
): boolean {
  for (let node = composedParent(password); node; node = composedParent(node)) {
    const text = textUpTo(node, SURROUNDING_TEXT_MAX)
    if (text.length > SURROUNDING_TEXT_MAX) return false
    const closerPassword = [...node.querySelectorAll("input")].some(
      (field) => field !== password && index.isEffectivePassword(field),
    )
    if (closerPassword) return false
    if (FORGOT_PASSWORD_HINT.test(text)) return true
  }
  return false
}

/**
 * Whether a field that looks like a username, with no password field beside it, starts a login: it
 * says it takes a login identifier, or it only looks like a phone number and a button near it signs
 * in. Checkout, contact and sign-up forms ask for a phone too.
 */
function loneFieldSignsIn(field: HTMLInputElement): boolean {
  if (namesLoginIdentifier(field)) return true
  if (!suggestsOnlyPhone(field)) return false
  const group = buttonGroupOf(field)
  if (!group) return false
  return controlLabels(group, BUTTONS).some((label) =>
    SIGN_IN_LABEL.test(label),
  )
}

export interface FoundFields {
  /**
   * Fields that get the icon: visible password fields, the username field before each, and fields
   * that look like a username on their own, as on the first page of a two-step login.
   */
  login: HTMLInputElement[]
  /** Password fields that take a new password; they get the icon and a generated password offered. */
  newPassword: HTMLInputElement[]
  /**
   * Fields that take a one-time code. A field found as a login field stays one, unless the page
   * marks it as a one-time code field, which login fields leave out. A code split over
   * one-character boxes counts once, as its first box, so moving from box to box while typing does
   * not reopen the menu.
   */
  code: HTMLInputElement[]
}

/** The fillable inputs of each scope, a form or the document, found once per lookup. */
export class FieldIndex {
  private readonly cache = new Map<ParentNode, HTMLInputElement[]>()
  private readonly fixes: ActiveSiteFixes
  private readonly hasOverrides: boolean

  constructor(
    root: Document = document,
    private readonly onShadowRoot?: (root: ShadowRoot) => void,
    fixes?: ActiveSiteFixes,
  ) {
    this.fixes = fixes ?? documentFixes(root)
    this.hasOverrides = Object.keys(this.fixes.fields).some(
      (role) => role !== "unknown",
    )
  }

  scope(element: Element): ParentNode {
    return scopeOf(element, forcedBoundaryOf(element, this.fixes))
  }

  inputs(scope: ParentNode): HTMLInputElement[] {
    let inputs = this.cache.get(scope)
    if (!inputs) {
      const limit =
        scope.nodeType === Node.DOCUMENT_NODE
          ? this.fixes.maxInputsPerPage
          : this.fixes.maxInputsPerForm
      if (limit <= 0) {
        inputs = []
      } else {
        const fillable = deepInputs(scope, this.onShadowRoot).filter(isFillable)
        const textLikeCount = fillable.filter(
          (input) => input.type === "password" || TYPED_TYPES.has(input.type),
        ).length
        inputs = textLikeCount > limit ? [] : fillable
      }
      this.cache.set(scope, inputs)
    }
    return inputs
  }

  // The page scan includes nested forms. A field outside them must never be paired with their inputs.
  private readonly grouped = new Map<ParentNode, HTMLInputElement[]>()
  private peers(scope: ParentNode) {
    let peers = this.grouped.get(scope)
    if (!peers) {
      peers = this.inputs(scope).filter((input) => this.scope(input) === scope)
      this.grouped.set(scope, peers)
    }
    return peers
  }

  private readonly overrides = new Map<
    ParentNode,
    Map<HTMLInputElement, FieldRole>
  >()
  role(input: HTMLInputElement): FieldRole | null {
    const local = userRole(input)
    if (local) return local
    if (ignoredBySite(input, this.fixes)) return "unknown"
    if (!this.hasOverrides) return null
    const scope = this.scope(input)
    let roles = this.overrides.get(scope)
    if (!roles) {
      roles = fieldOverrides(this.peers(scope), this.fixes)
      this.overrides.set(scope, roles)
    }
    return roles.get(input) ?? null
  }

  isEffectivePassword(input: HTMLInputElement): boolean {
    const forced = this.role(input)
    if (!forced) return isPasswordField(input)
    return (
      (forced === "currentPassword" || forced === "newPassword") &&
      hasPasswordType(input)
    )
  }

  /**
   * Prefer an identifiable username to a nearer generic text field (e.g. a domain).
   * Only look farther within a form, and never past another password for a better match.
   */
  usernameFor(password: HTMLInputElement): HTMLInputElement | null {
    const scope = this.scope(password)
    const inputs = this.peers(scope)
    let preferred: HTMLInputElement | null = null
    let nearest: HTMLInputElement | null = null
    for (let index = inputs.indexOf(password) - 1; index >= 0; index--) {
      const input = inputs[index]
      if (!input) continue
      // An explicit correction outranks the site's suggestion, then the nearest likely field.
      const forced = this.role(input)
      if (forced === "username") {
        if (userRole(input) === "username") return input
        preferred = input
        continue
      }
      if ((preferred || nearest) && this.isEffectivePassword(input)) break
      if (preferred) continue
      if (
        forced !== null ||
        !isTextField(input) ||
        NAME_PART_HINT.test(hintWords(input))
      )
        continue
      if (
        scope === password.ownerDocument ||
        preferredUsername(input, nearest === null)
      )
        preferred = input
      nearest ??= input
    }
    return preferred ?? nearest
  }

  /**
   * The first current-password field after a username field in the same form. New-password fields
   * are skipped so filling a saved login never overwrites a registration or password-change field.
   */
  passwordFor(username: HTMLInputElement): HTMLInputElement | null {
    const inputs = this.peers(this.scope(username))
    const start = inputs.indexOf(username)
    if (start < 0) return null
    return (
      inputs
        .slice(start + 1)
        .find(
          (field) =>
            this.isEffectivePassword(field) && !this.isNewPassword(field),
        ) ?? null
    )
  }

  /**
   * Whether a password field takes a new password: site rules, the page or the field's name say so,
   * or its form has more password fields. A page's `new-password` mark is overruled by a
   * forgot-password link or a single-password form with explicit login signals.
   * Three fields are the current password, a new one and its
   * confirmation. Two are either a new password and its confirmation, as on sign-up, or the current
   * password and a new one; the first field counts as new only when the second asks to confirm it
   * or a username comes before it. Taking a current password for a new one would let a suggested
   * password overwrite it, so the unclear case keeps the first field as the current one. A form's
   * only password field is new when its form looks like a sign-up. A page's `current-password`
   * mark gives way only to a form that clearly signs up, as on Twitch's sign-up form.
   */
  isNewPassword(input: HTMLInputElement): boolean {
    const role = this.role(input)
    if (role) return role === "newPassword"
    const form = forcedFormKind(input, this.fixes)
    if (form) return form === "signup"

    if (hasAutocomplete(input, "current-password"))
      return this.signUpPoints(input) > CLEAR_SIGN_UP_POINTS
    if (marksNewPassword(input)) return this.markedPasswordIsNew(input)
    if (namesCurrentPassword(input)) return false
    if (namesNewPassword(input)) return true
    const passwords = this.peers(this.scope(input)).filter((field) =>
      this.isEffectivePassword(field),
    )
    const index = passwords.indexOf(input)
    if (index < 0) return false
    if (passwords.length === 1) return this.signUpPoints(input) > 0
    if (index > 0) return true
    if (passwords.length > 2) return false
    const second = passwords[1] as HTMLInputElement
    if (marksNewPassword(second) || namesNewPassword(second)) return false
    return namesConfirmation(second) || this.usernameFor(input) !== null
  }

  private markedPasswordIsNew(input: HTMLInputElement): boolean {
    if (namesNewPassword(input)) return true
    if (nearForgotPassword(input, this)) return false
    const form = formOf(input)
    if (!form || namesConfirmation(input) || !explicitlySignsIn(form))
      return true
    const passwords = this.inputs(form).filter((field) =>
      this.isEffectivePassword(field),
    )
    return passwords.length !== 1 || !this.usernameFor(input)
  }

  /**
   * How strongly the form of a password field looks like a sign-up: the points of `form-kind`,
   * with one for each typed field beyond a sign-in form's; above zero for a sign-up. A
   * forgot-password link near the field makes it a sign-in's, whatever the points.
   */
  private signUpPoints(password: HTMLInputElement): number {
    if (nearForgotPassword(password, this)) return Number.NEGATIVE_INFINITY
    const group = buttonGroupOf(password)
    if (!group) return pagePoints(password.ownerDocument)
    const { points: buttons, submit } = buttonSignals(group)
    // On mixed pages a registration heading can appear several times above a login.
    // The local submit action outranks page hints, but cannot by itself undo current-password.
    if (submit < 0) return submit
    const page = pagePoints(password.ownerDocument)
    const typedFields = this.inputs(group).filter((field) =>
      TYPED_TYPES.has(field.type),
    ).length
    const score =
      page +
      buttons +
      requirementPoints(group) +
      Math.max(0, typedFields - MAX_FIELDS_BESIDE_USERNAME)
    if (submit > 0 && score <= 0) return 1
    if (score === 0 && buttons === 0 && page === 0 && namedSignUpForm(group))
      return 1
    return score
  }

  loginFields(root: Document): HTMLInputElement[] {
    const inputs = this.inputs(root)
    const fields = new Set<HTMLInputElement>()
    for (const password of inputs.filter((input) =>
      this.isEffectivePassword(input),
    )) {
      if (this.isNewPassword(password)) continue
      fields.add(password)
      const username = this.usernameFor(password)
      if (username) fields.add(username)
    }
    for (const input of inputs) {
      const forced = this.role(input)
      if (forced === "unknown" || forced === "code") continue
      if (forced === "username") {
        fields.add(input)
        continue
      }
      if (
        !fields.has(input) &&
        looksLikeUsername(input) &&
        !this.peers(this.scope(input)).some((field) =>
          this.isEffectivePassword(field),
        ) &&
        !this.inLongerForm(input) &&
        loneFieldSignsIn(input)
      ) {
        fields.add(input)
      }
    }
    return [...fields]
  }

  /**
   * Whether a field's form asks for more than a login step: other fields there are marked for
   * other data, such as an address or a card, or there are more typed fields than a login step
   * has. Outside a form the document holds every field of the page, so they are not counted.
   */
  private inLongerForm(input: HTMLInputElement): boolean {
    const form = formOf(input)
    if (!form) return false
    const others = this.inputs(form).filter(
      (field) => field !== input && TYPED_TYPES.has(field.type),
    )
    return (
      others.length > MAX_FIELDS_BESIDE_USERNAME || others.some(marksOtherData)
    )
  }

  newPasswordFields(root: Document): HTMLInputElement[] {
    return this.inputs(root).filter(
      (input) => this.isEffectivePassword(input) && this.isNewPassword(input),
    )
  }

  codeFields(
    root: Document,
    knownLoginFields: readonly HTMLInputElement[],
  ): HTMLInputElement[] {
    const found = new Set<HTMLInputElement>()
    for (const input of this.inputs(root)) {
      const forced = this.role(input)
      if (forced && forced !== "code") continue
      if (
        (forced === "code" ||
          isCodeField(input) ||
          this.isUnlabelledCodeBox(input)) &&
        !knownLoginFields.includes(input)
      )
        found.add(this.codeBoxes(input)[0] ?? input)
    }
    return [...found]
  }

  /**
   * Whether `input` is one of a row of one-character boxes as long as an authenticator's code.
   * Pages often leave such boxes without a name or label of their own.
   */
  private isUnlabelledCodeBox(input: HTMLInputElement): boolean {
    if (!mayTakeCodeCharacter(input)) return false
    const boxes = this.codeBoxes(input)
    const holdsCode =
      boxes.length >= MIN_CODE_BOXES && boxes.length <= MAX_CODE_BOXES
    return holdsCode && boxes.every(mayTakeCodeCharacter)
  }

  /**
   * The one-character boxes a code is split over, in order, when `field` is one of them; otherwise
   * just `field`.
   */
  codeBoxes(field: HTMLInputElement): HTMLInputElement[] {
    if (!isCharacterBox(field, this)) return [field]
    const inputs = this.peers(this.scope(field))
    const index = inputs.indexOf(field)
    if (index < 0) return [field]
    let start = index
    while (start > 0 && isCharacterBox(inputs[start - 1], this)) start--
    let end = index
    while (end + 1 < inputs.length && isCharacterBox(inputs[end + 1], this))
      end++
    return inputs.slice(start, end + 1)
  }
}

/**
 * Whether an input is one box of a code split over one-character boxes. Some pages leave
 * `maxlength` off such boxes, so a typed box drawn about as wide as it is tall counts too; text
 * fields are drawn much wider than they are tall.
 */
function isCharacterBox(
  input: HTMLInputElement | undefined,
  index: FieldIndex,
): boolean {
  if (!input) return false
  const role = index.role(input)
  if (role && role !== "code") return false
  if (input.maxLength === 1) return true
  if (!TYPED_TYPES.has(input.type)) return false
  const rect = input.getBoundingClientRect()
  return rect.height > 0 && rect.width <= rect.height * MAX_BOX_ASPECT_RATIO
}

/** The page's login, new-password and code fields, found in one pass over the page. */
export function findFields(
  root: Document,
  onShadowRoot?: (root: ShadowRoot) => void,
  fixes?: ActiveSiteFixes,
): FoundFields {
  return withRoleScan(root, () => {
    const index = new FieldIndex(root, onShadowRoot, fixes)
    const login = index.loginFields(root)
    const newPassword = index.newPasswordFields(root)
    return {
      login,
      newPassword,
      code: index.codeFields(root, [...login, ...newPassword]),
    }
  })
}

export function codeBoxes(field: HTMLInputElement): HTMLInputElement[] {
  return new FieldIndex(field.ownerDocument).codeBoxes(field)
}

/** The username and password fields a login for `anchor` goes into. */
export function fillTargets(anchor: HTMLInputElement): {
  username: HTMLInputElement | null
  password: HTMLInputElement | null
} {
  const index = new FieldIndex(anchor.ownerDocument)
  const role = index.role(anchor)
  if (role === "unknown" || role === "code" || role === "newPassword")
    return { username: null, password: null }
  if (index.isEffectivePassword(anchor)) {
    if (index.isNewPassword(anchor)) return { username: null, password: null }
    return { username: index.usernameFor(anchor), password: anchor }
  }
  return { username: anchor, password: index.passwordFor(anchor) }
}

/**
 * What new-password fields set for a password: the first `passwordrules` attribute among them
 * and the strictest length limits, which apply as the same password goes into each.
 */
export function fieldRulesOf(
  fields: readonly HTMLInputElement[],
  anchor?: HTMLInputElement,
): FieldRules {
  const minimums = fields
    .map((field) => field.minLength)
    .filter((length) => length > 0)
  const maximums = fields
    .map((field) => field.maxLength)
    .filter((length) => length > 0)
  const hints = fields[0] && passwordHints(fields[0])
  const primary = anchor && fields[0] === anchor && !namesConfirmation(anchor)
  let passwordState: FieldRules["passwordState"]
  if (primary) {
    const count = fields.filter((field) => field.value).length
    if (count === 0) passwordState = "empty"
    else passwordState = count === fields.length ? "filled" : "partial"
  }
  return {
    ...(passwordState ? { passwordState } : {}),
    ...(hints ? { hints } : {}),
    rules:
      fields
        .map((field) => field.getAttribute("passwordrules"))
        .find((rules) => rules?.trim()) ?? null,
    minLength: minimums.length ? Math.max(...minimums) : null,
    maxLength: maximums.length ? Math.min(...maximums) : null,
  }
}

/** The fields a generated password goes into: `anchor` and the others of its form, such as a confirmation. */
export function newPasswordTargets(
  anchor: HTMLInputElement,
  fields: readonly HTMLInputElement[],
): HTMLInputElement[] {
  const index = new FieldIndex(anchor.ownerDocument)
  const scope = index.scope(anchor)
  return fields.filter(
    (field) => field === anchor || index.scope(field) === scope,
  )
}

/** Limit registration to unambiguous, empty fields of the same form. Re-run on click. */
export function signupTargets(
  anchor: HTMLInputElement,
  passwords: readonly HTMLInputElement[],
) {
  const form = anchor.form
  if (
    !form ||
    passwords[0] !== anchor ||
    passwords.length > 2 ||
    namesConfirmation(anchor) ||
    passwords.some((input) => input.form !== form)
  )
    return null
  const index = new FieldIndex(anchor.ownerDocument)
  if (!index.isNewPassword(anchor)) return null
  let email: HTMLInputElement | undefined
  let username: HTMLInputElement | undefined
  for (const field of index.inputs(form)) {
    if (field.form !== form) continue
    if (field.type === "password" && !passwords.includes(field)) return null
    const role = index.role(field)
    if (
      (role && role !== "username") ||
      !["text", "email"].includes(field.type) ||
      marksOtherData(field) ||
      suggestsOnlyPhone(field)
    )
      continue
    const mail =
      field.type === "email" ||
      hasAutocomplete(field, "email") ||
      /\be-?mail\b|邮箱/i.test(hintWords(field))
    if (mail) {
      if (email) return null
      email = field
    } else if (
      role === "username" ||
      hasAutocomplete(field, "username") ||
      /\buser[ _-]?name\b|用户名/i.test(hintWords(field))
    ) {
      if (username) return null
      username = field
    }
  }
  if (username?.value) username = undefined
  if (email?.value) email = undefined
  return username || email ? { username, email } : null
}

export function registrationRules(
  anchor: HTMLInputElement,
  fields: readonly HTMLInputElement[],
): FieldRules {
  const passwords = newPasswordTargets(anchor, fields)
  const targets = signupTargets(anchor, passwords)
  const rules = fieldRulesOf(passwords, anchor)
  if (targets)
    rules.signup = { username: !!targets.username, email: !!targets.email }
  return rules
}
