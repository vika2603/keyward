import { VaultError } from "@/lib/providers/types"
import { keepWorkerRunning } from "@/lib/worker-lifetime"

/** How long a popup-gated request waits for user action before timing out. */
const CHOICE_MS = 5 * 60_000
/**
 * How long the popup has to connect after `openChooser()` resolves; if the browser never shows it
 * (e.g. headless or blocked), the gate settles with `onShowTimeout` so the site is never stuck.
 */
const SHOW_MS = 5000

interface ActivePrompt<TState, TOutcome> {
  state: TState
  shown: boolean
  answering: boolean
  left: boolean
  settle: (outcome: TOutcome) => void
}

export interface PopupPromptLifecycle {
  /** A popup showing the prompt connected; returns what to call once that popup closes. */
  showing(): () => void
}

/**
 * Reusable single-request gate for background flows that open the extension popup to ask the user
 * for a decision (HTTP basic/digest auth, modal WebAuthn passkeys).
 *
 * Guarantees:
 * - At most one pending prompt at a time.
 * - Automatic fallback if the popup fails to appear within `SHOW_MS`.
 * - Automatic timeout after `CHOICE_MS`.
 * - Safe popup disconnect handling: a popup that closes ends only the prompt it showed, and
 *   waits if an async answer is already in flight.
 */
export class PopupPromptGate<TState, TOutcome> implements PopupPromptLifecycle {
  private active: ActivePrompt<TState, TOutcome> | null = null

  constructor(
    private readonly openChooser: () => Promise<void>,
    private readonly outcomes: {
      onShowTimeout: () => TOutcome
      onTimeout: () => TOutcome
      onLeave: () => TOutcome
    },
  ) {}

  get current(): TState | null {
    return this.active?.state ?? null
  }

  get busy(): boolean {
    return this.active !== null
  }

  /** Opens the popup and waits until settled by user action, timeout, or disconnect. */
  ask(state: TState): Promise<TOutcome> {
    const settled = new Promise<TOutcome>((resolve) => {
      const timer = setTimeout(
        () => entry.settle(this.outcomes.onTimeout()),
        CHOICE_MS,
      )
      const entry: ActivePrompt<TState, TOutcome> = {
        state,
        shown: false,
        answering: false,
        left: false,
        settle: (outcome) => {
          if (this.active !== entry) return
          clearTimeout(timer)
          this.active = null
          resolve(outcome)
        },
      }
      this.active = entry
      this.openChooser().then(
        () =>
          setTimeout(() => {
            if (!entry.shown) entry.settle(this.outcomes.onShowTimeout())
          }, SHOW_MS),
        () => entry.settle(this.outcomes.onShowTimeout()),
      )
    })
    return keepWorkerRunning(settled)
  }

  /** Runs an async answer step against the active prompt, ensuring disconnect safety. */
  async answer(compute: (state: TState) => Promise<TOutcome>): Promise<void> {
    const entry = this.active
    if (!entry) throw new VaultError("The site stopped asking", "pageChanged")
    if (entry.answering)
      throw new VaultError("Already answering", "invalidInput")
    entry.answering = true
    try {
      const outcome = await compute(entry.state)
      if (this.active !== entry)
        throw new VaultError("The site stopped asking", "pageChanged")
      entry.settle(outcome)
    } finally {
      entry.answering = false
      // Settling again is a no-op, so this only releases a prompt whose answer threw after disconnect.
      if (entry.left) entry.settle(this.outcomes.onLeave())
    }
  }

  /** Settles the active prompt immediately, if one exists. */
  settle(outcome: TOutcome): void {
    this.active?.settle(outcome)
  }

  /**
   * Marks the prompt as shown once a popup's runtime port connects. Returns what to call when that
   * popup closes: it ends only the prompt the popup showed, as a popup still closing after its
   * answer must not end the prompt the site asks next.
   */
  showing(): () => void {
    const entry = this.active
    if (!entry) return () => {}
    entry.shown = true
    return () => this.leave(entry)
  }

  /** Settles the prompt whose popup closed, or defers that while an async answer is running. */
  private leave(entry: ActivePrompt<TState, TOutcome>): void {
    if (this.active !== entry) return
    if (entry.answering) entry.left = true
    else entry.settle(this.outcomes.onLeave())
  }
}
