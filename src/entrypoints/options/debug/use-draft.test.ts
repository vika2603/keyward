// @vitest-environment happy-dom

import { act } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { renderHook } from "@/components/keyward/test-support"
import { draftFor, type Transport, templates, toRequest } from "./request"
import { useDraft } from "./use-draft"

function openDraft(kind: Transport) {
  const { result } = renderHook(useDraft)
  act(() => result.current.select(String(templates[kind][0]?.cmd), kind))
  return result
}

describe.each(["rawQuery", "rawPlain", "rawPost"] as const)(
  "%s editor",
  (kind) => {
    const methods = templates[kind].map(({ cmd, name }) => ({ cmd, name }))
    it.each(methods)(
      "preserves $name through both modes and reset",
      ({ cmd }) => {
        const draft = openDraft(kind)
        const command = String(cmd)
        const expected = toRequest(draftFor(kind, command))
        act(() => draft.current.select(command))
        for (const mode of ["form", "json", "form"] as const) {
          act(() => draft.current.switchMode(mode))
          expect(draft.current.mode).toBe(mode)
          act(() => {
            expect(draft.current.request()).toEqual(expected)
          })
        }
        act(() => draft.current.switchMode("json"))
        act(() =>
          draft.current.update({ body: "{", timeoutMs: "-1", qid: "edited" }),
        )
        act(() => draft.current.switchMode("form"))
        expect(draft.current.error?.input).toBe("body")
        expect(draft.current.draft.body).toBe("{")
        act(() => draft.current.reset())
        expect(draft.current.mode).toBe("json")
        expect(draft.current.error).toBeNull()
        act(() => {
          expect(draft.current.request()).toEqual(expected)
        })
      },
    )
  },
)

it("keeps the last edit and mode of each transport, including an incomplete draft", () => {
  const draft = openDraft("rawQuery")
  act(() => draft.current.update({ cmd: "42", qid: "Custom", replyCmd: "0" }))
  const query = draft.current.draft
  act(() => draft.current.changeTransport("rawPlain"))
  expect(draft.current.draft.cmd).toBe("")
  expect(draft.current.draft.body).toEqual([])
  act(() => draft.current.switchMode("json"))
  act(() => draft.current.update({ body: '{"unfinished":', timeoutMs: "750" }))
  const plain = draft.current.draft
  act(() => draft.current.changeTransport("rawPost"))
  act(() => draft.current.switchMode("json"))
  act(() => draft.current.update({ body: '{"active":false}', cmd: "31" }))
  const post = draft.current.draft
  for (const saved of [query, plain, post]) {
    act(() => draft.current.changeTransport(saved.kind))
    expect(draft.current.draft).toEqual(saved)
  }
})

it("returns to the last custom transport when leaving a built-in method", () => {
  const draft = openDraft("rawPlain")
  act(() => draft.current.select(""))
  expect(draft.current.kind).toBe("rawPlain")
  act(() => draft.current.changeTransport("rawPost"))
  act(() => draft.current.update({ cmd: "42", body: '{"draft": true}' }))
  act(() => draft.current.select("4", "rawQuery"))
  expect(draft.current.selected?.cmd).toBe(4)
  act(() => draft.current.select(""))
  expect(draft.current.preview).toEqual({
    kind: "rawPost",
    cmd: 42,
    message: { draft: true },
  })
})

it("keeps the user's JSON on a failed conversion and recovers without resetting", () => {
  const draft = openDraft("rawPlain")
  act(() => draft.current.switchMode("json"))
  for (const body of ["", "[", "null", "[]", "false", "1", '"text"']) {
    act(() => draft.current.update({ body }))
    act(() => draft.current.format())
    expect(draft.current.error?.input).toBe("body")
    act(() => draft.current.switchMode("form"))
    expect(draft.current.mode).toBe("json")
    expect(draft.current.draft.body).toBe(body)
    act(() => {
      expect(draft.current.request()).toBeUndefined()
    })
  }
  const value = {
    text: "行一\n行二 🧪",
    enabled: false,
    empty: null,
    count: -0.25,
    nested: [{ label: '"item"' }],
  }
  act(() => draft.current.update({ body: JSON.stringify(value) }))
  act(() => draft.current.switchMode("form"))
  expect(draft.current.error).toBeNull()
  expect(draft.current.mode).toBe("form")
  act(() => {
    expect(draft.current.request()).toMatchObject({ message: value })
  })
})

it("keeps invalid drafts per method and restores only the selected template", () => {
  const draft = openDraft("rawQuery")
  act(() => draft.current.switchMode("json"))
  act(() => draft.current.update({ body: '{"unfinished":' }))
  expect(draft.current.preview).toBeNull()
  act(() => draft.current.select("6"))
  expect(draft.current.preview).toMatchObject({
    cmd: 6,
    replyCmd: 4,
    timeoutMs: 600000,
  })
  act(() => draft.current.update({ timeoutMs: "32000" }))
  act(() => draft.current.select("4"))
  expect(draft.current.draft.body).toBe('{"unfinished":')
  act(() => draft.current.reset())
  expect(draft.current.preview).toMatchObject({ cmd: 4 })
  act(() => draft.current.select("6"))
  expect(draft.current.preview).toMatchObject({ timeoutMs: 32000 })
})

it("keeps a manually edited command separate from the known template", () => {
  const draft = openDraft("rawQuery")
  act(() => draft.current.update({ qid: "Custom", cmd: "42" }))
  act(() => draft.current.select("4"))
  expect(draft.current.preview).toMatchObject({
    cmd: 4,
    qid: "CmdGetLoginNames4URL",
  })
  act(() => draft.current.select(""))
  expect(draft.current.preview).toMatchObject({ cmd: 42, qid: "Custom" })
})

it("preserves both URL drafts when typed identifiers match another template", () => {
  const draft = openDraft("rawQuery")
  act(() =>
    draft.current.update({ urlMode: "manual", url: "listing.example.test" }),
  )
  act(() => draft.current.select("5"))
  act(() =>
    draft.current.update({ urlMode: "manual", url: "lookup.example.test" }),
  )
  act(() => draft.current.update({ cmd: "4", qid: "CmdGetLoginNames4URL" }))
  expect(draft.current.selected).toBeUndefined()
  act(() =>
    draft.current.update({ urlMode: "manual", url: "custom.example.test" }),
  )
  act(() => draft.current.select("4"))
  expect(draft.current.draft.url).toBe("listing.example.test")
  act(() => draft.current.select("5"))
  expect(draft.current.draft.url).toBe("lookup.example.test")
  act(() => draft.current.select(""))
  expect(draft.current.draft.url).toBe("custom.example.test")
})

it.each([
  ["rawPost", "13", "searchQueryURL"],
  ["rawQuery", "17", "username"],
] as const)("only omits an unfilled suggestion in %s %s", (kind, cmd, key) => {
  const draft = openDraft(kind)
  act(() => draft.current.select(cmd))
  const preview = draft.current.preview
  expect(preview).toBeDefined()
  expect(JSON.stringify(preview)).not.toContain(`"${key}"`)
  act(() => draft.current.switchMode("json"))
  act(() =>
    draft.current.update({ body: JSON.stringify({ [key]: "", extra: 1 }) }),
  )
  act(() => draft.current.switchMode("form"))
  act(() => draft.current.switchMode("json"))
  expect(JSON.parse(String(draft.current.draft.body))).toEqual({
    [key]: "",
    extra: 1,
  })
  expect(draft.current.request()).toEqual(draft.current.preview)
})

it("keeps parsed form fields available as transport validation changes", () => {
  const draft = openDraft("rawQuery")
  const body = draft.current.body
  expect(body?.URL).toBe("example.test")
  act(() =>
    draft.current.update({
      urlMode: "manual",
      url: "different.test",
      timeoutMs: "",
    }),
  )
  expect(draft.current.preview).toBeNull()
  expect(draft.current.body).toBe(body)
  act(() => {
    expect(draft.current.request()).toBeUndefined()
  })
  expect(draft.current.error?.input).toBe("timeoutMs")
  act(() => draft.current.update({ timeoutMs: "300" }))
  expect(draft.current.body).toBe(body)
  expect(draft.current.preview).toMatchObject({
    url: "different.test",
    body,
    timeoutMs: 300,
  })
})

it("keeps explicit optional fields and the sent JSON snapshot apart from later edits", () => {
  const draft = openDraft("rawQuery")
  act(() => draft.current.select("17"))
  const source = '{ "username": "", "nested": [1] }'
  act(() => draft.current.update({ body: source, timeoutMs: "" }))
  expect(draft.current.preview).toBeNull()
  expect(draft.current.body).toHaveProperty("username", "")
  const body = draft.current.body
  act(() => draft.current.update({ timeoutMs: "15000" }))
  expect(draft.current.body).toBe(body)
  const sent = draft.current.request()
  expect(sent).toBe(draft.current.preview)
  expect(draft.current.draft.body).toBe(source)
  act(() => draft.current.update({ body: '{"nested":[2]}' }))
  act(() => draft.current.addOptional({ key: "username", value: "changed" }))
  expect(draft.current.body).toEqual({ username: "changed", nested: [2] })
  expect(sent).toMatchObject({ body: { username: "", nested: [1] } })
})

it("flags malformed form fields immediately and JSON only on action", () => {
  const draft = openDraft("rawQuery")
  act(() =>
    draft.current.update({
      body: [{ id: "row", key: "count", type: "number", value: "-" }],
    }),
  )
  expect(draft.current.issue).toMatchObject({ index: 0, input: "value" })
  expect(draft.current.preview).toBeNull()
  act(() => draft.current.update({ body: "{" }))
  expect(draft.current.issue).toBeNull()
  expect(draft.current.error).toBeNull()
  expect(draft.current.preview).toBeNull()
  act(() => draft.current.format())
  expect(draft.current.error?.input).toBe("body")
  expect(draft.current.draft.body).toBe("{")
})
