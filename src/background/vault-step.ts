import type { VaultStep } from "@/lib/activity-log"
import {
  type ActivityStats,
  diagnostics,
  type LookupTrace,
} from "@/lib/diagnostics"
import type {
  FrameRef,
  NewLogin,
  VaultProvider,
  VaultUnlock,
} from "@/lib/providers/types"
import { instrument } from "@/lib/trace-method"

type ReadArgs<Page extends URL | null> = [
  loginId: string,
  page: Page,
  trace?: LookupTrace,
]

function attachRead<Page extends URL | null>(
  [loginId, page]: ReadArgs<Page>,
  trace: LookupTrace,
): ReadArgs<Page> {
  return [loginId, page, trace]
}

/** The operation name selects both the report label and the method signature. */
type StepName = VaultStep extends `vault.${infer Name}` ? Name : never
function vaultStep<K extends StepName>(
  operation: `vault.${K}`,
  project?: (value: Awaited<ReturnType<VaultSteps[K]>>) => ActivityStats,
  attach?: (
    args: Parameters<VaultSteps[K]>,
    trace: LookupTrace,
  ) => Parameters<VaultSteps[K]>,
) {
  type Args = Parameters<VaultSteps[K]>
  type Value = Awaited<ReturnType<VaultSteps[K]>>
  return instrument<VaultSteps, Args, Value>(function (...args) {
    const source = this.provider.kind
    const tracing = diagnostics.tracing
    return {
      activity: {
        channel: "worker",
        source,
        operation,
        parentId: this.parentId,
      },
      withTrace: (trace) =>
        trace.detail && attach ? attach(args, trace) : args,
      summarize: (value) =>
        tracing && diagnostics.tracing && project
          ? { result: project(value) }
          : {},
    }
  })
}

/** Each call keeps its own context. No credential or unlock material is stored on the instance. */
export class VaultSteps {
  constructor(
    readonly provider: VaultProvider,
    private readonly vaultId: string,
    readonly parentId?: number,
  ) {}

  @vaultStep(
    "vault.readUsername",
    (value) => ({ hasUsername: !!value }),
    attachRead,
  )
  readUsername(...args: ReadArgs<URL>) {
    const { provider } = this
    if (!provider.username) throw new TypeError("Username lookup unavailable")
    return provider.username(this.vaultId, ...args)
  }

  @vaultStep(
    "vault.readCredential",
    (value) => ({
      hasUsername: !!value.username,
      hasPassword: !!value.password,
      customFields: value.fields?.length ?? 0,
    }),
    attachRead,
  )
  readCredential(...args: ReadArgs<URL | null>) {
    return this.provider.credential(this.vaultId, ...args)
  }

  @vaultStep(
    "vault.readCode",
    (value) => ({ hasCode: !!value.code }),
    ([loginId, page, frame], trace) => [loginId, page, frame, trace],
  )
  readCode(
    ...args: [
      loginId: string,
      page: URL | null,
      frame?: FrameRef,
      trace?: LookupTrace,
    ]
  ) {
    return this.provider.oneTimeCode(this.vaultId, ...args)
  }

  @vaultStep("vault.saveLogin", undefined, ([login, attempt], trace) => [
    login,
    attempt,
    trace.id,
  ])
  saveLogin(...args: [login: NewLogin, attempt?: string, parentId?: number]) {
    return this.provider.save(this.vaultId, ...args)
  }

  @vaultStep(
    "vault.updateLogin",
    (value) => ({
      confirmed: value.confirmed === true,
    }),
    ([id, login], trace) => [id, login, trace.id],
  )
  updateLogin(...args: [loginId: string, login: NewLogin, parentId?: number]) {
    return this.provider.update(this.vaultId, ...args)
  }

  @vaultStep("vault.unlockForSave", undefined, ([answer], trace) => [
    answer,
    trace.id,
  ])
  unlockForSave(...args: [answer: VaultUnlock, parentId?: number]) {
    const { provider } = this
    if (!provider.unlockVault) throw new TypeError("Unlock unavailable")
    return provider.unlockVault(this.vaultId, ...args)
  }
}
