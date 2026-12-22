import type { ContentScriptContext } from "wxt/utils/content-script-context"

interface Listener {
  type: string
  handle: (event: Event) => void
  options?: AddEventListenerOptions
}

/**
 * Listens for the page's events on the document and inside the shadow roots that hold fields.
 * Focus moving between two fields of one shadow root reaches the document not at all, and an event
 * from inside a closed root reaches it as coming from the root's host. Such a root gets the
 * listeners itself, and the listeners above it leave its events to them.
 */
export class PageEvents {
  private readonly listeners: Listener[] = []
  private readonly roots = new Set<ShadowRoot>()
  /** The hosts of `roots`, which an event's path passes on its way out of them. */
  private readonly hosts = new WeakSet<Element>()

  constructor(private readonly ctx: ContentScriptContext) {
    ctx.onInvalidated(() => this.roots.clear())
  }

  on<K extends keyof DocumentEventMap>(
    type: K,
    listener: (event: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void {
    const entry: Listener = {
      type,
      handle: (event) => {
        const target = event.currentTarget
        if (target && !this.isFromRootWithin(event, target))
          listener(event as DocumentEventMap[K])
      },
      options,
    }
    this.listeners.push(entry)
    this.attach(document, entry)
    for (const root of this.roots) this.attach(root, entry)
  }

  /** Release detached component trees and stop intercepting their events after a rescan. */
  watchFields(fields: readonly Element[]): void {
    const active = new Set<ShadowRoot>()
    for (const field of fields) {
      let root = field.getRootNode()
      while (root instanceof ShadowRoot && !active.has(root)) {
        active.add(root)
        root = root.host.getRootNode()
      }
    }
    for (const root of this.roots) {
      if (active.has(root)) continue
      for (const { type, handle, options } of this.listeners)
        root.removeEventListener(type, handle, options)
      this.hosts.delete(root.host)
      this.roots.delete(root)
    }
    for (const root of active) {
      if (this.roots.has(root)) continue
      this.roots.add(root)
      this.hosts.add(root.host)
      for (const entry of this.listeners) this.attach(root, entry)
    }
  }

  private attach(
    target: Document | ShadowRoot,
    { type, handle, options }: Listener,
  ): void {
    this.ctx.addEventListener(target, type, handle, options)
  }

  /** Whether the event comes from a root listened to inside `target`, whose listeners take it. */
  private isFromRootWithin(event: Event, target: EventTarget): boolean {
    if (!this.roots.size) return false
    for (const node of event.composedPath()) {
      if (node === target) return false
      if (node instanceof Element && this.hosts.has(node)) return true
    }
    return false
  }
}
