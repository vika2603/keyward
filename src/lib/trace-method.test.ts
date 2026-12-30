import { expect, it, vi } from "vitest"
import {
  type Activity,
  activityCounts,
  Diagnostics,
  diagnostics,
} from "@/lib/diagnostics"
import { VaultError } from "@/lib/providers/types"
import { traced, traceStep } from "./trace-method"

const activity: Activity = {
  channel: "worker",
  source: "background",
  operation: "shortcut.fill",
}

it("bypasses all projections and preserves the receiver, arity and promise when disabled", async () => {
  const journal = new Diagnostics()
  const reply = Promise.resolve("private-reply")
  const describe = vi.fn(() => ({ activity }))
  const receiver = {
    reply,
    run: traced(
      function (this: { reply: Promise<string> }, ...args: [string, number?]) {
        expect(args).toStrictEqual(["private-input"])
        return this.reply
      },
      describe,
      () => journal,
    ),
  }
  expect(receiver.run("private-input")).toBe(reply)
  expect(describe).not.toHaveBeenCalled()
  expect(journal.snapshot.entries).toEqual([])
})

it.each(["journal", "describe", "withTrace", "summarize"])(
  "runs once with the original arguments and result if %s fails",
  async (phase) => {
    const journal = new Diagnostics()
    journal.setRecording(true)
    const reply = { password: "private-reply" }
    const run = vi.fn(async (_input: string) => reply)
    const fail = () => {
      throw new Error("private-projection")
    }
    const invoke = traced(
      run,
      () => {
        if (phase === "describe") return fail()
        return {
          activity,
          withTrace: phase === "withTrace" ? fail : undefined,
          summarize: phase === "summarize" ? fail : undefined,
        }
      },
      () => (phase === "journal" ? fail() : journal),
    )
    await expect(invoke("private-input")).resolves.toBe(reply)
    expect(run).toHaveBeenCalledExactlyOnceWith("private-input")
    expect(journal.snapshot.entries).toHaveLength(
      phase === "journal" || phase === "describe" ? 0 : 1,
    )
    expect(JSON.stringify(journal.snapshot)).not.toContain("private-")
  },
)

it("preserves the rejection even when the error projection throws", async () => {
  const journal = new Diagnostics()
  journal.setRecording(true)
  const error = new VaultError("private-cancellation", "cancelled")
  const run = vi.fn(async () => {
    throw error
  })
  const invoke = traced(
    run,
    () => ({ activity }),
    () => journal,
  )
  await expect(invoke()).rejects.toBe(error)
  const broken = traced(
    run,
    () => ({
      activity,
      failure() {
        throw new Error("private-projection")
      },
    }),
    () => journal,
  )
  await expect(broken()).rejects.toBe(error)
  expect(run).toHaveBeenCalledTimes(2)
  expect(journal.snapshot.entries).toMatchObject([
    { status: "error", error: "failed" },
    { status: "cancelled", error: "cancelled" },
  ])
  expect(JSON.stringify(journal.snapshot)).not.toMatch(/private-|stack/)
})

it("keeps only finite counts and flags even when a projected object contains extra fields", () => {
  const projected = {
    items: 2,
    cacheHit: false,
    password: "private",
    username: "private",
    code: "123456",
    url: "https://private.test",
    failed: NaN,
    matches: Infinity,
  }
  expect(activityCounts(projected)).toStrictEqual({ items: 2, cacheHit: false })
})

it("never promotes an in-flight INFO call to TRACE or projects its reply after a downgrade", async ({
  onTestFinished,
}) => {
  diagnostics.setRecording(true)
  onTestFinished(() => {
    diagnostics.setRecording(false)
    diagnostics.configure("TRACE")
    diagnostics.clear()
  })
  const result = vi.fn((items: number) => ({ items }))
  const pending = Promise.withResolvers<number>()
  const ids: Array<number | undefined> = []
  class Reader {
    @traceStep("providers.allItems", { parent: 0, result })
    allItems(parentId?: number) {
      ids.push(parentId)
      return pending.promise
    }
  }
  const reader = new Reader()
  diagnostics.configure("INFO")
  expect(reader.allItems(345)).toBe(pending.promise)
  diagnostics.configure("TRACE")
  const running = reader.allItems(346)
  const [span] = diagnostics.snapshot.entries
  expect(span).toMatchObject({ parentId: 346, status: "pending" })
  expect(ids).toEqual([345, span?.id])
  diagnostics.configure("DEBUG")
  pending.resolve(12)
  await expect(running).resolves.toBe(12)
  expect(result).not.toHaveBeenCalled()
  expect(diagnostics.snapshot.entries).toHaveLength(1)
  expect(diagnostics.snapshot.entries[0]?.result).toBeUndefined()
})
