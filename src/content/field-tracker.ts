import type { ContentScriptContext } from "wxt/utils/content-script-context"
import { isLoopbackHost } from "@/lib/loopback"
import {
  composedParent,
  hasShadowRoot,
  mayBecomeShadowHost,
  pendingShadowCheck,
  withPageWrappers,
} from "./deep-dom"
import { isContextAlive } from "./extension-messages"
import {
  allFoundFields,
  type FoundFields,
  mentionsForgottenPassword,
  scanFields,
} from "./field-finder"
import { isVisible, MIN_VISIBLE_SIZE } from "./field-visibility"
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
    "name",
    "id",
    "aria-label",
    "data-testid",
    "placeholder",
    "can-field",
    "style",
    "class",
    "hidden",
    "disabled",
    "readonly",
    "open",
    // Dialogs and drawers that hide with visibility or opacity often key it on these.
    "aria-hidden",
    "inert",
  ],
}

/** Inputs that start a login form once shown: password fields and those the page marks for an account. */
const CANDIDATE_SELECTOR = [
  'input[type="password"]',
  'input[type="email"]',
  'input[autocomplete~="username" i]:not([type="hidden"])',
  'input[autocomplete~="one-time-code" i]:not([type="hidden"])',
].join(", ")
/**
 * Input types that never become fields: buttons, boxes to tick and pickers. Pages hide many of them
 * behind custom controls, which would crowd the hidden inputs watched.
 */
const UNTYPED_INPUT_TYPES = [
  "hidden",
  "checkbox",
  "radio",
  "submit",
  "button",
  "reset",
  "image",
  "file",
  "range",
  "color",
]
/** Inputs a user could type into once shown. */
const TYPED_INPUT_SELECTOR = `input:not(${UNTYPED_INPUT_TYPES.map((type) => `[type="${type}"]`).join(", ")})`
/** The most hidden inputs watched for being shown, so that a page full of hidden forms costs little. */
const MAX_WATCHED_HIDDEN = 32

const NO_FIELDS: FoundFields = {
  login: [],
  registration: [],
  newPassword: [],
  code: [],
}

/** Elements whose arrival or removal can add, remove or reveal fields. */
const FIELD_CHANGE_SELECTOR = "input, form, iframe, style, link"
/** Elements beside a field, outside its form too, whose words or label may classify it. */
const FIELD_CONTEXT_SELECTOR = 'a, button, label, [role="button"]'
/** The page's text that the field finder reads to tell a sign-up from a sign-in. */
const PAGE_TEXT_SELECTOR = "title, h1, h2"
/** The headings among that text; `title` would also match the title of every SVG icon. */
const HEADING_SELECTOR = "h1, h2"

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

/** Whether `target` is an input or a style sheet, whose own changes may reveal, hide or reclassify fields. */
function isInputOrStyleSheet(target: Node): boolean {
  if (target instanceof HTMLInputElement) return true
  return target instanceof Element && target.matches("style, link")
}

/** Whether `target` holds an input, also inside a shadow root. */
function holdsInput(target: Node, inputHosts: readonly Element[]): boolean {
  if (!isParentNode(target)) return false
  if (target.querySelector("input") !== null) return true
  return inputHosts.some((host) => target.contains(host))
}

/**
 * Whether the page lays out no box the size of a field for `input`, as when it or a container is
 * not displayed. Reads the layout size, without transforms, as a ResizeObserver reports it.
 */
function hasNoBox(input: HTMLInputElement): boolean {
  return (
    input.offsetWidth < MIN_VISIBLE_SIZE ||
    input.offsetHeight < MIN_VISIBLE_SIZE
  )
}

/** Whether a ResizeObserver entry reports a box the size of a field. */
function gotBox(entry: ResizeObserverEntry): boolean {
  const [box] = entry.borderBoxSize
  return (
    box !== undefined &&
    box.inlineSize >= MIN_VISIBLE_SIZE &&
    box.blockSize >= MIN_VISIBLE_SIZE
  )
}

/**
 * Whether a node the page added or removed may hold fields: it is or contains a field, a form, a
 * frame, a style sheet or an element with a shadow root, which a later scan looks into. Calls
 * `onEmptyHost` for each element in it that the page may give a shadow root later.
 */
function mayHoldFields(
  node: Node,
  inputHosts: readonly Element[],
  onEmptyHost: (element: Element) => void,
): boolean {
  if (!(node instanceof Element)) return false
  const holdsFieldElement =
    node.matches(FIELD_CHANGE_SELECTOR) ||
    node.querySelector(FIELD_CHANGE_SELECTOR) !== null
  if (holdsFieldElement) return true
  if (inputHosts.some((host) => node.contains(host))) return true
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT)
  for (let current: Node | null = node; current; current = walker.nextNode()) {
    if (!(current instanceof Element)) continue
    if (current.localName.includes("-") || current.shadowRoot !== null)
      return true
    if (mayBecomeShadowHost(current)) onEmptyHost(current)
  }
  return false
}

/** Whether a node the page added or removed may classify a field beside it. */
function holdsFieldContext(node: Node): boolean {
  const holdsControl =
    node instanceof Element &&
    (node.matches(FIELD_CONTEXT_SELECTOR) ||
      node.querySelector(FIELD_CONTEXT_SELECTOR) !== null)
  return holdsControl || mentionsForgottenPassword(node)
}

/**
 * Keeps the page's login, new-password and code fields up to date while the page changes. Only
 * changes that reach fields, forms, style sheets, shadow hosts or the text that classifies the
 * fields scan the page again, so a page that keeps changing elsewhere, as with a clock or a feed,
 * costs no scans. A change to the attributes of an element around the fields or around inputs the
 * last scan found hidden, or a plain element added there, such as a tooltip in `body`, only checks
 * whether one of those was shown or hidden, since pages do both all the time, as on scrolling. A
 * page can also show a hidden form through changes that do not reach its fields, such as a
 * sibling's class, a checked box or a media query, so the few hidden inputs that would start a
 * login are watched for getting a box. Discovered shadow roots are observed directly; custom
 * elements still awaiting shadow-root hydration are polled with bounded exponential backoff instead
 * of an unbounded interval.
 */
export class FieldTracker {
  private fields = NO_FIELDS
  /** Whether code fields count; null until the background was asked. */
  private codesAvailable: boolean | null = null
  /** Whether the last scan found code fields, counted or not. */
  private foundCodeFields = false
  /** Counts the questions about codes; only the answer to the latest one counts. */
  private codeQuestions = 0
  private askingCodes = false
  private running = false
  private observer: MutationObserver | null = null
  /** Watches the hidden inputs the last scan left out for being shown. */
  private hiddenWatcher: ResizeObserver | null = null
  private observedRoots = new WeakSet<Node>()
  /** The shadow hosts around the inputs the last scan found in shadow roots. */
  private inputHosts: Element[] = []
  /** The forms, button groups and labels of the fields the last scan found. */
  private textContexts: Element[] = []
  /** The fields the last scan found, which were shown then. */
  private shownFields: readonly HTMLInputElement[] = []
  /** Some of the inputs the last scan found hidden, which may be fields once shown. */
  private hiddenInputs: readonly HTMLInputElement[] = []
  /** The elements around `shownFields` and `hiddenInputs`, across shadow roots. */
  private visibilityHolders = new WeakSet<Node>()
  /** Every input the last scan saw. */
  private seenInputs = new WeakSet<HTMLInputElement>()
  /** The page's path at the last scan, which helps to tell a sign-up from a sign-in. */
  private scannedPath = ""
  /** Empty elements added since the last scan or check, which may have a shadow root by the next. */
  private emptyHosts: Element[] = []
  private scanTimer = 0
  private checkTimer = 0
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
      this.hiddenWatcher?.disconnect()
      clearTimeout(this.scanTimer)
      clearTimeout(this.checkTimer)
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
      this.isLogin(field) ||
      this.isRegistration(field) ||
      this.isNewPassword(field) ||
      this.isCode(field)
    )
  }

  isLogin(field: HTMLInputElement): boolean {
    return this.fields.login.includes(field)
  }

  isRegistration(field: HTMLInputElement): boolean {
    return this.fields.registration.includes(field)
  }

  isNewPassword(field: HTMLInputElement): boolean {
    return this.fields.newPassword.includes(field)
  }

  isCode(field: HTMLInputElement): boolean {
    return this.fields.code.includes(field)
  }

  start(): void {
    if (this.running || !isContextAlive(this.ctx)) return
    this.running = true
    this.observedRoots = new WeakSet<Node>()
    this.observer = new MutationObserver((records) => {
      if (!isContextAlive(this.ctx) || this.scanTimer) return
      // One batch often holds many changes to the same container.
      const containers = new Map<Node, boolean>()
      const surroundsInput = (target: Node) => {
        let surrounds = containers.get(target)
        if (surrounds === undefined) {
          surrounds = holdsInput(target, this.inputHosts)
          containers.set(target, surrounds)
        }
        return surrounds
      }
      const mayChangeFields =
        location.pathname !== this.scannedPath ||
        records.some((record) => this.mayChangeFields(record, surroundsInput))
      if (mayChangeFields) this.requestScan()
      else if (this.emptyHosts.length || records.some(this.mayShowOrHideInputs))
        this.requestCheck()
    })
    this.hiddenWatcher = new ResizeObserver((entries) => {
      if (isContextAlive(this.ctx) && entries.some(gotBox)) this.requestScan()
    })
    this.observeRoot(document.documentElement)
    this.scan()
  }

  stop(): void {
    this.running = false
    this.observer?.disconnect()
    this.observer = null
    this.hiddenWatcher?.disconnect()
    this.hiddenWatcher = null
    this.observedRoots = new WeakSet<Node>()
    this.inputHosts = []
    this.textContexts = []
    this.emptyHosts = []
    this.watchVisibility([], [])
    clearTimeout(this.hydrationTimer)
    this.hydrationTimer = 0
    clearTimeout(this.scanTimer)
    this.scanTimer = 0
    clearTimeout(this.checkTimer)
    this.checkTimer = 0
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

  /** Scans at once; does nothing while tracking is stopped. */
  scan(): void {
    if (!this.running || !isContextAlive(this.ctx)) return
    const found = withPageWrappers(() => this.readFields())
    this.foundCodeFields = found.code.length > 0
    if (
      this.foundCodeFields &&
      this.codesAvailable === null &&
      !this.askingCodes
    )
      void this.checkCodes()
    this.fields = { ...found, code: this.codesAvailable ? found.code : [] }
    this.options.onScan(this.fields)
    this.scheduleHydrationCheck()
  }

  /** Finds the page's fields and what to watch around them, without changing the page. */
  private readFields(): FoundFields {
    const shadowRoots = new Set<ShadowRoot>()
    this.scannedPath = location.pathname
    this.emptyHosts = []
    const {
      fields: found,
      inputs,
      visible,
    } = scanFields(document, (root) => {
      shadowRoots.add(root)
      this.observeRoot(root)
    })
    this.seenInputs = new WeakSet(inputs)
    if (
      window.top !== window ||
      (location.protocol !== "https:" && !isLoopbackHost(location.hostname))
    )
      found.registration = []
    const foundFields = allFoundFields(found)
    const hiddenInputs = this.watchHiddenInputs(
      [document, ...shadowRoots],
      foundFields,
      visible,
    )
    this.watchVisibility(foundFields, hiddenInputs)
    this.inputHosts = inputHostsOf(shadowRoots)
    this.textContexts = textContextsOf(foundFields)
    return found
  }

  /**
   * Whether another scan may count `input` as a field: the last one did not see it, or found it
   * hidden.
   */
  mayBecomeField(input: HTMLInputElement): boolean {
    return !this.seenInputs.has(input) || this.hiddenInputs.includes(input)
  }

  /**
   * Forgets whether code fields count, so that the next scan asks again; a question still waiting
   * was asked under the earlier configuration.
   */
  forgetCodes(): void {
    this.codesAvailable = null
    this.askingCodes = false
  }

  /**
   * Asks again whether code fields count when the last scan found any, and scans again only when
   * the answer changes which fields count, as when a vault with codes for the page was unlocked
   * or locked.
   */
  recheckCodes(): void {
    if (this.running && this.foundCodeFields) void this.checkCodes()
  }

  /**
   * Watches the inputs in `roots` that would start a login form but have no box, so that one
   * getting a box scans again. An input is watched only while it has no box, so one that a scan
   * finds still hidden, as by its opacity, sets off no further scans. Returns up to
   * `MAX_WATCHED_HIDDEN` hidden inputs in `roots` other than `fields`, which a change to an element
   * around them may show.
   */
  private watchHiddenInputs(
    roots: readonly ParentNode[],
    fields: readonly HTMLInputElement[],
    visible: typeof isVisible,
  ): HTMLInputElement[] {
    const watcher = this.hiddenWatcher
    if (!watcher) return []
    watcher.disconnect()
    const hidden: HTMLInputElement[] = []
    const shown = new Set(fields)
    let watched = 0
    for (const input of typedInputs(roots)) {
      const collectedAll =
        hidden.length === MAX_WATCHED_HIDDEN && watched === MAX_WATCHED_HIDDEN
      if (collectedAll) return hidden
      // The field finder's own check, as a page can also hide a form by scaling or clipping it.
      if (shown.has(input) || visible(input)) continue
      if (hidden.length < MAX_WATCHED_HIDDEN) hidden.push(input)
      const startsLogin = input.matches(CANDIDATE_SELECTOR)
      if (watched === MAX_WATCHED_HIDDEN || !startsLogin || !hasNoBox(input))
        continue
      watcher.observe(input, { box: "border-box" })
      watched++
    }
    return hidden
  }

  /** Remembers `fields` and `hiddenInputs` and the elements around them, for `visibilityChanged`. */
  private watchVisibility(
    fields: readonly HTMLInputElement[],
    hiddenInputs: readonly HTMLInputElement[],
  ): void {
    this.shownFields = fields
    this.hiddenInputs = hiddenInputs
    this.visibilityHolders = new WeakSet<Node>()
    for (const input of [...fields, ...hiddenInputs]) {
      for (
        let holder = composedParent(input);
        holder && !this.visibilityHolders.has(holder);
        holder = composedParent(holder)
      )
        this.visibilityHolders.add(holder)
    }
  }

  /** Whether a field the last scan found was hidden since, or an input it found hidden was shown. */
  private visibilityChanged(): boolean {
    return (
      this.shownFields.some((field) => !isVisible(field)) ||
      this.hiddenInputs.some(isVisible)
    )
  }

  /**
   * Checks after a short wait whether a field or a hidden input was shown or hidden, or an added
   * element got a shadow root, and scans only when one was. A scan already waiting covers the check.
   */
  private requestCheck(): void {
    if (!this.running || this.scanTimer || this.checkTimer) return
    this.checkTimer = window.setTimeout(() => {
      this.checkTimer = 0
      if (this.scanTimer || !this.running) return
      const emptyHosts = this.emptyHosts
      this.emptyHosts = []
      const gotShadowRoot = (host: Element) =>
        host.isConnected && hasShadowRoot(host)
      if (this.visibilityChanged() || emptyHosts.some(gotShadowRoot))
        this.scan()
    }, SCAN_DELAY_MS)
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
    const needsScan = this.running && pendingShadowCheck()
    if (!needsScan) {
      this.hydrationDelayMs = HYDRATION_INITIAL_MS
      return
    }
    const delay = this.hydrationDelayMs
    this.hydrationDelayMs = Math.min(delay * 2, HYDRATION_MAX_MS)
    this.hydrationTimer = window.setTimeout(() => {
      this.hydrationTimer = 0
      if (!this.running || this.scanTimer) return
      if (needsScan()) this.scan()
      else this.scheduleHydrationCheck()
    }, delay)
  }

  /** Asks whether code fields count, and scans again when the answer changes which fields count. */
  private async checkCodes(): Promise<void> {
    const question = ++this.codeQuestions
    this.askingCodes = true
    const available = await this.options.askCodes()
    if (question !== this.codeQuestions) return
    this.askingCodes = false
    if (available === null || this.ctx.isInvalid || !this.running) return
    const counted = this.codesAvailable === true
    this.codesAvailable = available
    if (available !== counted) this.scan()
  }

  /** Keyward's icons and overlays change with every move of the menu; they hold no fields. */
  private readonly isKeywardChange = (record: MutationRecord): boolean =>
    record.type === "childList"
      ? [...record.addedNodes, ...record.removedNodes].every(
          this.options.isKeywardNode,
        )
      : this.options.isKeywardNode(record.target)

  private mayChangeFields(
    record: MutationRecord,
    surroundsInput: (target: Node) => boolean,
  ): boolean {
    if (this.isKeywardChange(record)) return false
    if (record.type === "characterData")
      return this.changesFieldText(record.target)
    if (record.type === "attributes") return isInputOrStyleSheet(record.target)
    if (isInputOrStyleSheet(record.target)) return true
    if (this.changesFieldText(record.target)) return true
    const changed = [...record.addedNodes, ...record.removedNodes].filter(
      (node) => !this.options.isKeywardNode(node),
    )
    if (
      changed.some(
        (node) =>
          this.holdsPageText(node) ||
          mayHoldFields(node, this.inputHosts, (host) =>
            this.emptyHosts.push(host),
          ),
      )
    )
      return true
    if (!surroundsInput(record.target)) return false
    // The visibility check covers no hidden inputs beyond those it watches.
    const leavesInputsUnchecked =
      this.hiddenInputs.length === MAX_WATCHED_HIDDEN
    return leavesInputsUnchecked || changed.some(holdsFieldContext)
  }

  /** Whether a change to an element or its children may show or hide a field or a hidden input in it. */
  private readonly mayShowOrHideInputs = (record: MutationRecord): boolean =>
    record.type !== "characterData" &&
    this.visibilityHolders.has(record.target) &&
    !this.isKeywardChange(record)

  /**
   * Whether a node the page added or removed is or holds the page's title or main headings while
   * fields are found, as when the page swaps its heading for another to switch to signing up.
   */
  private readonly holdsPageText = (node: Node): boolean => {
    if (this.shownFields.length === 0 || !(node instanceof Element))
      return false
    return (
      node instanceof HTMLTitleElement ||
      node.matches(HEADING_SELECTOR) ||
      node.querySelector(HEADING_SELECTOR) !== null
    )
  }

  /**
   * Whether a change to the text in `target` may tell the fields found apart differently: it is in
   * the page's title or main headings, or in the form, buttons or labels of a field, as when a form
   * switches between signing in and signing up by its words alone.
   */
  private readonly changesFieldText = (target: Node): boolean => {
    if (this.shownFields.length === 0) return false
    const element = target instanceof Element ? target : target.parentElement
    if (element?.closest(PAGE_TEXT_SELECTOR)) return true
    return this.textContexts.some((context) => context.contains(target))
  }
}

/** Iterate lazily so reaching both watch limits avoids querying further shadow roots. */
function* typedInputs(roots: readonly ParentNode[]) {
  for (const root of roots)
    yield* root.querySelectorAll<HTMLInputElement>(TYPED_INPUT_SELECTOR)
}
