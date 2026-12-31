import { expect } from "vitest"
import { it } from "./fixtures"

declare const chrome: typeof browser

it("loads the clipboard listener in a real offscreen document without storage access", async ({
  extension,
}) => {
  const { context, serviceWorker } = extension
  await serviceWorker.evaluate(async () => {
    await chrome.offscreen.createDocument({
      url: "/offscreen.html",
      reasons: ["CLIPBOARD" as Browser.offscreen.Reason],
      justification:
        "Check clipboard initialization without reading or writing the clipboard",
    })
  })
  // An offscreen document is not a tab. Runtime.enable replays startup exceptions,
  // including rejected promises that otherwise never reach the worker's console.
  const session = await context.newCDPSession(await context.newPage())
  const { targetInfos } = await session.send("Target.getTargets")
  const target = targetInfos.find(
    (item) => item.url === extension.extensionUrl("offscreen.html"),
  )
  if (!target) throw new Error("Missing offscreen document")
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: false,
  })
  const failures: string[] = []
  const ready = Promise.withResolvers<unknown>()
  session.on("Target.receivedMessageFromTarget", (event) => {
    if (event.sessionId !== sessionId) return
    const data = JSON.parse(event.message)
    if (data.method === "Runtime.exceptionThrown")
      failures.push(
        data.params.exceptionDetails.exception?.description ??
          data.params.exceptionDetails.text,
      )
    if (data.id === 2) ready.resolve(data.result?.result?.value)
  })
  await session.send("Target.sendMessageToTarget", {
    sessionId,
    message: JSON.stringify({ id: 1, method: "Runtime.enable" }),
  })
  await session.send("Target.sendMessageToTarget", {
    sessionId,
    message: JSON.stringify({
      id: 2,
      method: "Runtime.evaluate",
      params: { expression: "chrome.runtime.onMessage.hasListeners()" },
    }),
  })
  expect(await ready.promise).toBe(true)
  expect(failures).toEqual([])
})
