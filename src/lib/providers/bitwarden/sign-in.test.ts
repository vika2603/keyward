import { beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { VaultCrypto } from "./crypto"
import { SignInFlow } from "./sign-in"

const SERVER = "https://vault.example.test"

/** The server's answers to the sign-ins, in the order they are asked for. */
const answers = vi.hoisted(() => [] as Promise<unknown>[])

vi.mock("./auth", () => ({
  signIn: async () => answers.shift(),
}))

const secondStepFor = (email: string) => ({
  kind: "secondStep",
  pending: { email, passwordHash: "hash", methods: ["authenticator"] },
})

function flow() {
  const finish = vi.fn(async () => "account")
  return {
    finish,
    flow: new SignInFlow(async () => ({}) as VaultCrypto, finish),
  }
}

const signIn = (signInFlow: SignInFlow, email: string) =>
  signInFlow.signIn(SERVER, { email, password: "master" })

beforeEach(() => {
  fakeBrowser.reset()
  answers.length = 0
})

it("tells a sign-in that still waits for the user of one that started or completed meanwhile", async () => {
  const { flow: signInFlow } = flow()
  const answer = Promise.withResolvers<unknown>()
  answers.push(answer.promise)
  const askedBefore = signInFlow.overtakenCheck()
  expect(askedBefore).not.toThrow()

  const running = signIn(signInFlow, "alex@example.test")
  expect(askedBefore).toThrowError(
    expect.objectContaining({ code: "cancelled" }),
  )
  const askedDuring = signInFlow.overtakenCheck()
  expect(askedDuring).not.toThrow()
  answer.resolve(secondStepFor("alex@example.test"))
  await running
  expect(askedDuring).toThrowError(
    expect.objectContaining({ code: "cancelled" }),
  )
  expect(signInFlow.overtakenCheck()).not.toThrow()
})

it("keeps the second step of the newer sign-in when the older one is answered last", async () => {
  const { flow: signInFlow, finish } = flow()
  const older = Promise.withResolvers<unknown>()
  answers.push(
    older.promise,
    Promise.resolve(secondStepFor("new@example.test")),
  )
  const olderSignIn = signIn(signInFlow, "old@example.test")
  await vi.waitFor(() => expect(answers).toHaveLength(1))
  await signIn(signInFlow, "new@example.test")

  older.resolve({ kind: "signedIn", result: {} })
  await expect(olderSignIn).rejects.toMatchObject({ code: "cancelled" })
  expect(finish).not.toHaveBeenCalled()
  expect(await signInFlow.pendingSignIn()).toMatchObject({
    email: "new@example.test",
  })
})
