import type { ContentScriptContext } from "wxt/utils/content-script-context"
import { hasPendingShadowHosts } from "./deep-dom"
import { isContextAlive } from "./extension-messages"
import { type FoundFields, findFields } from "./field-finder"
import { buttonGroupOf } from "./form-kind"

/** How long a scan waits after a change to the page, so that a burst of changes scans once. */
const SCAN_DELAY_MS = 300
/** Initial delay before re-checking custom elements awaiting shadow-root hydration. */
const HYDRATION_INITIAL_MS = 500
/** Upper bound for exponential backoff while waiting for custom elements to hydrate. */
const HYDRATION_MAX_MS = 8000

const OBSERVE_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  // Frameworks rewrite a button's or heading's text node in place, which only this reports.
  characterData: true,
  attributes: true,
  attributeFilter: [
    "type",
    "style",
    "class",
    "hidden",
    "disabled",
    "readonly",
    "open",
  ],
}

const NO_FIELDS: FoundFields = { login: [], newPassword: [], code: [] }

/** Elements whose arrival or removal can add, remove or reveal fields. */
const FIELD_CHANGE_SELECTOR = "input, form, iframe, style, link"
/** The page's text that the field finder reads to tell a sign-up from a sign-in. */
const PAGE_TEXT_SELECTOR = "title, h1, h2"

function isParentNode(node: Node): node is Node & ParentNode {
  return (
    node.nodeType === Node.ELEMENT_NODE ||
    node.nodeType === Node.DOCUMENT_NODE ||
    node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
  )
}

function hostOf(element: Element): Element | null {
  const root = element.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

/**
 * The hosts of the shadow roots that hold inputs, with every host around them, so that a change to
 * an element outside a shadow root can be told to reach its fields.
 */
function inputHostsOf(roots: Iterable<ShadowRoot>): Element[] {
  const hosts = new Set<Element>()
  for (const root of roots) {
    if (root.querySelector("input") === null) continue
    for (
      let host: Element | null = root.host;
      host && !hosts.has(host);
      host = hostOf(host)
    )
      hosts.add(host)
  }
  return [...hosts]
}

/**
 * The elements whose text classifies `fields`: the form or the group of buttons that goes with each
 * field, and its labels.
 */
function textContextsOf(fields: readonly HTMLInputElement[]): Element[] {
  const contexts = new Set<Element>()
  for (const field of fields) {
    const group = buttonGroupOf(field)
    if (group) contexts.add(group)
    for (const label of field.labels ?? []) contexts.add(label)
  }
  return [...contexts]
}

/**
 * Whether a change to `target`'s attributes or children may reveal, hide or reclassify fields: it is
 * a field or a style sheet, or holds a field, also inside a shadow root.
 */
function touchesFields(target: Node, inputHosts: readonly Element[]): boolean {
  if (target instanceof HTMLInputElement) return true
  if (!isParentNode(target)) return false
  if (target instanceof Element && target.matches("style, link")) return true
  if (target.querySelector("input") !== null) return true
  return inputHosts.some((host) => target.contains(host))
}

/**
 * Whether a node the page added or removed may hold fields: it is or contains a field, a form, a
 * frame, a style sheet or an element with a shadow root, which a later scan looks into.
 */
function mayHoldFields(node: Node, inputHosts: readonly Element[]): boolean {
  if (!(node instanceof Element)) return false
  const holdsFieldElement =
    node.matches(FIELD_CHANGE_SELECTOR) ||
    node.querySelector(FIELD_CHANGE_SELECTOR) !== null
  if (holdsFieldElement) return true
  if (inputHosts.some((host) => node.contains(host))) return true
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT)
  for (let current: Node | null = node; current; current = walker.nextNode()) {
    const mayHostShadowRoot =
      current instanceof Element &&
      (current.localName.includes("-") || current.shadowRoot !== null)
    if (mayHostShadowRoot) return true
  }
  return false
}

/**
 * Keeps the page's login, new-password and code fields up to date while the page changes. Only
 * changes that reach fields, forms, style sheets, shadow hosts or the text that classifies the
 * fields scan the page again, so a page that keeps changing elsewhere, as with a clock or a feed,
 * costs no scans. Discovered shadow roots are observed directly; custom elements still awaiting
 * shadow-root hydration are polled with bounded exponential backoff instead of an unbounded
 * interval.
 */
export class FieldTracker {
  private fields = NO_FIELDS
  /** Whether code fields count; null until the background was asked. */
  private codesAvailable: boolean | null = null
  private askingCodes = false
  private running = false
  private observer: MutationObserver | null = null
  private observedRoots = new WeakSet<Node>()
  /** The shadow hosts around the inputs the last scan found in shadow roots. */
  private inputHosts: Element[] = []
  /** The forms, button groups and labels of the fields the last scan found. */
  private textContexts: Element[] = []
  private scanTimer = 0
  private hydrationTimer = 0
  private hydrationDelayMs = HYDRATION_INITIAL_MS

  constructor(
    private readonly ctx: ContentScriptContext,
    private readonly options: {
      /** Keyward's own elements in the page, whose changes need no scan. */
      isKeywardNode: (node: Node) => boolean
      /** Whether a ready vault has one-time codes for the frame; null when the answer no longer counts. */
      askCodes: () => Promise<boolean | null>
      /** Called after every scan, and with no fields once tracking stops. */
      onScan: (fields: FoundFields) => void
    },
  ) {
    ctx.onInvalidated(() => {
      this.observer?.disconnect()
      clearTimeout(this.scanTimer)
      clearTimeout(this.hydrationTimer)
    })
  }

  get login(): readonly HTMLInputElement[] {
    return this.fields.login
  }

  get newPassword(): readonly HTMLInputElement[] {
    return this.fields.newPassword
  }

  get code(): readonly HTMLInputElement[] {
    return this.fields.code
  }

  has(field: HTMLInputElement): boolean {
    return (
      this.isLogin(field) || this.isNewPassword(field) || this.isCode(field)
    )
  }

  isLogin(field: HTMLInputElement): boolean {
    return this.fields.login.includes(field)
  }

  isNewPassword(field: HTMLInputElement): boolean {
    return this.fields.newPassword.includes(field)
  }

  isCode(field: HTMLInputElement): boolean {
    return this.fields.code.includes(field)
  }

  start(): void {
    if (!isContextAlive(this.ctx)) return
    this.running = true
    this.observedRoots = new WeakSet<Node>()
    this.observer = new MutationObserver((records) => {
      if (!isContextAlive(this.ctx)) return
      if (records.some(this.mayChangeFields)) this.requestScan()
    })
    this.observeRoot(document.documentElement)
    this.scan()
  }

  stop(): void {
    this.running = false
    this.observer?.disconnect()
    this.observer = null
    this.observedRoots = new WeakSet<Node>()
    this.inputHosts = []
    this.textContexts = []
    clearTimeout(this.hydrationTimer)
    this.hydrationTimer = 0
    clearTimeout(this.scanTimer)
    this.scanTimer = 0
    this.fields = NO_FIELDS
    this.options.onScan(this.fields)
  }

  /**
   * Scans after a short wait, so that a burst of changes scans once; a scan already waiting covers
   * the request. Does nothing while tracking is stopped.
   */
  requestScan(): void {
    if (!this.running || this.scanTimer) return
    this.hydrationDelayMs = HYDRATION_INITIAL_MS
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = 0
      this.scan()
    }, SCAN_DELAY_MS)
  }

  scan(): void {
    if (!isContextAlive(this.ctx)) return
    const shadowRoots = new Set<ShadowRoot>()
    const found = findFields(document, (root) => {
      shadowRoots.add(root)
      this.observeRoot(root)
    })
    this.inputHosts = inputHostsOf(shadowRoots)
    this.textContexts = textContextsOf([
      ...found.login,
      ...found.newPassword,
      ...found.code,
    ])
    if (found.code.length && this.codesAvailable === null)
      void this.checkCodes()
    this.fields = { ...found, code: this.codesAvailable ? found.code : [] }
    this.options.onScan(this.fields)
    this.scheduleHydrationCheck()
  }

  /**
   * Asks again whether code fields count. A configuration follows every change of the vaults, so
   * an unlock after the page loaded shows the code fields' icon too.
   */
  forgetCodes(): void {
    this.codesAvailable = null
  }

  private observeRoot(root: Node): void {
    if (!this.observer || this.observedRoots.has(root)) return
    this.observedRoots.add(root)
    this.observer.observe(root, OBSERVE_OPTIONS)
  }

  /** Re-scans with exponential backoff only while custom elements are awaiting shadow roots. */
  private scheduleHydrationCheck(): void {
    clearTimeout(this.hydrationTimer)
    this.hydrationTimer = 0
    if (!this.running || !hasPendingShadowHosts()) {
      this.hydrationDelayMs = HYDRATION_INITIAL_MS
      return
    }
    const delay = this.hydrationDelayMs
    this.hydrationDelayMs = Math.min(delay * 2, HYDRATION_MAX_MS)
    this.hydrationTimer = window.setTimeout(() => {
      this.hydrationTimer = 0
      if (this.running) this.scan()
    }, delay)
  }

  /** Asks once whether code fields count, and scans again when they do. */
  private async checkCodes(): Promise<void> {
    if (this.askingCodes) return
    this.askingCodes = true
    const available = await this.options.askCodes()
    this.askingCodes = false
    if (available === null || this.ctx.isInvalid || !this.running) return
    this.codesAvailable = available
    if (available) this.scan()
  }

  /** Keyward's icons and overlays change with every move of the menu; they hold no fields. */
  private readonly isKeywardChange = (record: MutationRecord): boolean =>
    record.type === "childList"
      ? [...record.addedNodes, ...record.removedNodes].every(
          this.options.isKeywardNode,
        )
      : this.options.isKeywardNode(record.target)

  private readonly mayChangeFields = (record: MutationRecord): boolean => {
    if (this.isKeywardChange(record)) return false
    if (record.type === "characterData")
      return this.changesFieldText(record.target)
    if (touchesFields(record.target, this.inputHosts)) return true
    if (record.type !== "childList") return false
    if (this.changesFieldText(record.target)) return true
    return [...record.addedNodes, ...record.removedNodes].some(
      (node) =>
        !this.options.isKeywardNode(node) &&
        mayHoldFields(node, this.inputHosts),
    )
  }

  /**
   * Whether a change to the text in `target` may tell the fields found apart differently: it is in
   * the page's title or main headings, or in the form, buttons or labels of a field, as when a form
   * switches between signing in and signing up by its words alone.
   */
  private readonly changesFieldText = (target: Node): boolean => {
    if (this.textContexts.length === 0) return false
    const element = target instanceof Element ? target : target.parentElement
    if (element?.closest(PAGE_TEXT_SELECTOR)) return true
    return this.textContexts.some((context) => context.contains(target))
  }
}
