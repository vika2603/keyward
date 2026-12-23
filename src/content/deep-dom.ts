/**
 * Walking the page across shadow roots, as web components put fields there. A login form is the
 * nearest non-wrapper `<form>` across shadow boundaries.
 */

/** The elements that may hold a shadow root, by the DOM standard, besides custom elements. */
const SHADOW_HOST_NAMES = new Set([
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BODY",
  "DIV",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "MAIN",
  "NAV",
  "P",
  "SECTION",
  "SPAN",
])

/** Minimum descendants a direct child `<form>` of `body` must hold to count as a page wrapper. */
const PAGE_WRAPPER_MIN_ELEMENTS = 100
/** Share of `body` descendants a wrapper `<form>` holds before it is ignored as a form boundary. */
const PAGE_WRAPPER_BODY_RATIO = 0.5
/** Max branching levels climbed to infer a local form container inside a page-wrapper `<form>`. */
const LOCAL_CONTAINER_MAX_LEVELS = 5
const SUBMIT_SELECTOR =
  'button[type="submit"], button:not([type]), input[type="submit"], [role="button"]'

/** Deadline for an undefined custom element to upgrade before we stop re-checking it. */
const AWAITING_DEFINITION_TTL_MS = 60_000
/** Deadline for a defined custom element to attach its shadow root during lazy hydration. */
const AWAITING_SHADOW_TTL_MS = 30_000
/** Upper bound on the hosts polled between scans, so that a poll stays cheap on heavy SPA pages. */
const MAX_POLLED_CUSTOM_HOSTS = 200

/** Hosts of Keyward's own shadow roots, such as the field icons', which no page walk enters. */
const ownHosts = new WeakSet<Element>()

/**
 * The closed root of each element asked, or null once it is settled. Asking the browser costs
 * about ten times the walk itself on a large page, so non-custom elements are asked once while
 * custom elements stay pending until they hydrate or expire.
 */
const closedRoots = new WeakMap<Element, ShadowRoot | null>()

interface PendingCustomHost {
  firstSeenAt: number
  definedAt: number | null
}

/** When each custom element without a shadow root was first seen, so that its wait ends. */
const customHostTimes = new WeakMap<Element, PendingCustomHost>()
/** Custom elements that may still attach a shadow root, polled between scans. */
const pendingCustomHosts = new Set<Element>()
/** Until when hosts beyond the polled ones may still attach a root, which only a scan can tell. */
let unpolledHostsUntil = 0

export function markOwnHost(host: Element): void {
  ownHosts.add(host)
}

function deadlineOf({ firstSeenAt, definedAt }: PendingCustomHost): number {
  return definedAt === null
    ? firstSeenAt + AWAITING_DEFINITION_TTL_MS
    : definedAt + AWAITING_SHADOW_TTL_MS
}

function trackPendingCustomHost(element: Element, defined: boolean): boolean {
  const now = Date.now()
  let times = customHostTimes.get(element)
  if (!times) {
    times = { firstSeenAt: now, definedAt: null }
    customHostTimes.set(element, times)
  }
  if (defined) times.definedAt ??= now
  const deadline = deadlineOf(times)
  if (now >= deadline) {
    pendingCustomHosts.delete(element)
    return false
  }
  if (pendingCustomHosts.size < MAX_POLLED_CUSTOM_HOSTS)
    pendingCustomHosts.add(element)
  else if (!pendingCustomHosts.has(element))
    unpolledHostsUntil = Math.max(unpolledHostsUntil, deadline)
  return true
}

/**
 * Check just the still-hydrating hosts on the next timer tick. Keep this scan's candidates
 * even if a focus lookup discovers one of their roots before the timer fires. While more hosts
 * wait than are polled, keep the full scan.
 */
export function pendingShadowCheck(): (() => boolean) | null {
  const now = Date.now()
  for (const element of pendingCustomHosts) {
    const times = customHostTimes.get(element)
    const expired = !times || now >= deadlineOf(times)
    if (!element.isConnected || expired) pendingCustomHosts.delete(element)
    if (expired) closedRoots.set(element, null)
  }
  if (now < unpolledHostsUntil) return () => true
  if (!pendingCustomHosts.size) return null
  const pending = [...pendingCustomHosts]
  return () =>
    pending.some((host) => host.isConnected && shadowRootOf(host) !== null)
}

/**
 * An element's shadow root, a closed one included: a page closes a root to keep other scripts
 * out, and the browser still gives it to the extension.
 */
function shadowRootOf(element: Element): ShadowRoot | null {
  if (ownHosts.has(element)) return null
  if (element.shadowRoot) {
    pendingCustomHosts.delete(element)
    return element.shadowRoot
  }
  const known = closedRoots.get(element)
  if (known !== undefined) return known
  const custom = element.localName.includes("-")
  if (!custom && !SHADOW_HOST_NAMES.has(element.nodeName)) return null
  if (!(element instanceof HTMLElement)) return null
  if (!browser.runtime?.id) return null
  let root: ShadowRoot | null = null
  try {
    root =
      (browser.dom?.openOrClosedShadowRoot?.(element) as ShadowRoot | null) ??
      null
  } catch {
    // The extension context can invalidate mid-scan when the extension reloads.
    return null
  }
  if (root) {
    pendingCustomHosts.delete(element)
    closedRoots.set(element, root)
    return root
  }
  if (!custom) {
    closedRoots.set(element, null)
    return null
  }
  const defined = element.matches(":defined")
  if (!trackPendingCustomHost(element, defined)) closedRoots.set(element, null)
  return null
}

/** The element an event started at, inside any shadow root, rather than the retargeted host. */
export function eventOrigin(event: Event): EventTarget | null {
  return event.composedPath()[0] ?? event.target
}

/** The focused element, looking into shadow roots. */
export function deepActiveElement(): Element | null {
  let active = document.activeElement
  while (active) {
    const inner = shadowRootOf(active)?.activeElement
    if (!inner) break
    active = inner
  }
  return active
}

/** The nearest ancestor matching a selector, continuing past shadow roots to their hosts. */
export function composedClosest(
  element: Element,
  selector: string,
): Element | null {
  let current: Element | null = element
  while (current) {
    const found = current.closest(selector)
    if (found) return found
    const root = current.getRootNode()
    current = root instanceof ShadowRoot ? root.host : null
  }
  return null
}

export function composedParent(element: Element): Element | null {
  if (element.parentElement) return element.parentElement
  const root = element.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

/** The forms judged so far while `withPageWrappers` runs. */
let judgedForms: Map<HTMLFormElement, boolean> | null = null

/**
 * Judges each form only once while `read` runs, since judging counts the page's elements. The page
 * must not change meanwhile, so it is for one synchronous reading only.
 */
export function withPageWrappers<T>(read: () => T): T {
  if (judgedForms) return read()
  judgedForms = new Map()
  try {
    return read()
  } finally {
    judgedForms = null
  }
}

function isPageWrapperForm(form: HTMLFormElement): boolean {
  const judged = judgedForms?.get(form)
  if (judged !== undefined) return judged
  const wrapsPage = wrapsWholePage(form)
  judgedForms?.set(form, wrapsPage)
  return wrapsPage
}

/**
 * Whether `form` wraps the whole page (as in ASP.NET WebForms), in which case treating it as a
 * single form mixes unrelated header search bars and login boxes together. Requires page-level
 * landmarks (header/nav/footer) so a long standalone sign-up form with many `<option>` tags is
 * never misclassified as a page wrapper.
 */
function wrapsWholePage(form: HTMLFormElement): boolean {
  const body = form.ownerDocument.body
  if (!body || form.parentElement !== body) return false
  if (!form.querySelector("header, nav, footer")) return false
  let formElements = 0
  for (const element of form.getElementsByTagName("*")) {
    if (element.nodeName !== "OPTION" && element.nodeName !== "OPTGROUP")
      formElements++
  }
  if (formElements < PAGE_WRAPPER_MIN_ELEMENTS) return false
  let bodyElements = 0
  for (const element of body.getElementsByTagName("*")) {
    if (element.nodeName !== "OPTION" && element.nodeName !== "OPTGROUP")
      bodyElements++
  }
  return formElements > bodyElements * PAGE_WRAPPER_BODY_RATIO
}

function nearestFormElement(element: Element): HTMLFormElement | null {
  if (element instanceof HTMLInputElement && element.form) return element.form
  const form = composedClosest(element, "form")
  return form instanceof HTMLFormElement ? form : null
}

export function formOf(element: Element): HTMLFormElement | null {
  const form = nearestFormElement(element)
  if (!form || isPageWrapperForm(form)) return null
  return form
}

/** Walk out through shadow hosts, stopping before the default overlay mount point. */
function* overlayAncestors(element: Element): Iterable<Element> {
  const documentElement = element.ownerDocument.documentElement
  for (
    let ancestor = composedParent(element);
    ancestor && ancestor !== documentElement;
    ancestor = composedParent(ancestor)
  ) {
    yield ancestor
  }
}

function isOpenDialog(element: Element): element is HTMLDialogElement {
  return element instanceof HTMLDialogElement && element.open
}

/** Icons must stay inside an open native dialog because it can make the rest of the page inert. */
export function openDialogOf(element: Element): HTMLDialogElement | null {
  for (const ancestor of overlayAncestors(element))
    if (isOpenDialog(ancestor)) return ancestor
  return null
}

/**
 * The nearest enclosing modal container (`<dialog open>` or ARIA `aria-modal="true"` dialog)
 * holding `element`, or null when `element` is not inside a modal. Mounting overlays inside the
 * modal subtree keeps them interactive under `<dialog>.showModal()` inertness and modal focus traps.
 */
export function modalContainerOf(element: Element): HTMLElement | null {
  for (const ancestor of overlayAncestors(element)) {
    if (isOpenDialog(ancestor)) return ancestor
    if (!(ancestor instanceof HTMLElement)) continue
    const role = ancestor.getAttribute("role")
    if (
      (role === "dialog" || role === "alertdialog") &&
      ancestor.getAttribute("aria-modal") === "true"
    )
      return ancestor
  }
  return null
}

function hasInteractiveFormChild(
  node: Element,
  ignoredForm: HTMLFormElement | null,
): boolean {
  for (const nestedForm of node.querySelectorAll("form")) {
    if (nestedForm === ignoredForm || isPageWrapperForm(nestedForm)) continue
    if (
      nestedForm.querySelector(
        'input:not([type="hidden"]), button, select, textarea',
      )
    )
      return true
  }
  return false
}

/**
 * Walks up from a field inside a page-wrapper `<form>` to find the tightest local container
 * holding sibling inputs or a submit control, stopping before the wrapper form itself.
 */
function localContainerInsideWrapper(
  element: Element,
  wrapperForm: HTMLFormElement,
): Element | null {
  let levels = 0
  let fallback: Element | null = null
  for (
    let node = composedParent(element);
    node && node !== wrapperForm && node !== element.ownerDocument.body;
    node = composedParent(node)
  ) {
    if (hasInteractiveFormChild(node, wrapperForm)) return fallback
    const visibleInputs = node.querySelectorAll(
      'input:not([type="hidden"])',
    ).length
    if (visibleInputs > 1 || node.querySelector(SUBMIT_SELECTOR)) return node
    if (visibleInputs >= 1) fallback = node
    if (node.childElementCount > 1 && ++levels >= LOCAL_CONTAINER_MAX_LEVELS)
      break
  }
  return fallback
}

/**
 * Where a field's form fields are: an explicit boundary when given, its non-wrapper form, a tight
 * local container when inside a page-wrapper `<form>`, or the whole document when it has none.
 */
export function scopeOf(
  element: Element,
  forcedBoundary?: Element | null,
): ParentNode {
  if (forcedBoundary) return forcedBoundary
  const nearest = nearestFormElement(element)
  if (nearest) {
    if (!isPageWrapperForm(nearest)) return nearest
    return (
      localContainerInsideWrapper(element, nearest) ?? element.ownerDocument
    )
  }
  return element.ownerDocument
}

export type FormControlElement =
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement

function isFormControl(node: Node): node is FormControlElement {
  return (
    node instanceof HTMLInputElement ||
    node instanceof HTMLSelectElement ||
    node instanceof HTMLTextAreaElement
  )
}

/** Visit controls in tree order, reporting every shadow root so it can be observed. */
function deepControls<T extends FormControlElement>(
  scope: ParentNode,
  matches: (node: Node) => node is T,
  onShadowRoot?: (root: ShadowRoot) => void,
): T[] {
  const found: T[] = []
  const visit = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (matches(node)) found.push(node)
      if (!(node instanceof Element)) continue
      const shadow = shadowRootOf(node)
      if (shadow) {
        onShadowRoot?.(shadow)
        visit(shadow)
      }
    }
  }
  visit(scope)
  return found
}

export function deepInputs(
  scope: ParentNode,
  onShadowRoot?: (root: ShadowRoot) => void,
): HTMLInputElement[] {
  return deepControls(
    scope,
    (node) => node instanceof HTMLInputElement,
    onShadowRoot,
  )
}

export function deepFormControls(scope: ParentNode): FormControlElement[] {
  return deepControls(scope, isFormControl)
}
