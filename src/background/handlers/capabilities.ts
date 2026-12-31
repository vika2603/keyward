import type { Sender } from "@/lib/messaging"
import {
  type VaultArgs,
  VaultError,
  type VaultProvider,
} from "@/lib/providers/types"
import { parentArg } from "@/lib/trace-method"
import type { Providers } from "../providers"
import { popupOnly } from "./senders"
import { requireText } from "./validation"

function notEditable(): VaultError {
  return new VaultError("The login cannot be changed", "notEditable")
}

export function noNotes(): VaultError {
  return new VaultError("The vault keeps no notes", "notFound")
}

/** The vault a request names, checked, with its provider. */
export function namedVault(providers: Providers, vaultId: unknown) {
  const checkedId = requireText(vaultId, "vaultId")
  return { vaultId: checkedId, provider: providers.providerOf(checkedId) }
}

export function vaultFolders(providers: Providers) {
  return async (input: { vaultId?: unknown }, { activityId }: Sender) => {
    const { provider, vaultId } = namedVault(providers, input.vaultId)
    return provider.folders?.(vaultId, ...parentArg(activityId)) ?? []
  }
}

/** A validated string as the sole argument of an operation on a vault. */
export function textArg<Key extends string>(key: Key) {
  return (input: Partial<Record<Key, unknown>>): [string] => [
    requireText(input[key], key),
  ]
}

export function textPair<Input>(
  first: keyof Input & string,
  second: keyof Input & string,
) {
  return (input: Input): [string, string] => [
    requireText(input[first], first),
    requireText(input[second], second),
  ]
}

type Operation<Input, Args extends unknown[], Result> = [
  select: (
    provider: VaultProvider,
  ) => ((...args: VaultArgs<Args>) => Promise<Result>) | undefined,
  // The API declaration defines the payload keys. A parser cannot introduce its own.
  parse: (input: NoInfer<Input>) => [...Args],
  missing?: () => VaultError,
]

/** The handler chooses a method. The request supplies only the vault ID and validated arguments. */
export function popupVault(providers: Providers) {
  function call<Input, Args extends unknown[], Result>([
    select,
    parse,
    missing = notEditable,
  ]: Operation<Input, Args, Result>) {
    return (input: Input & { vaultId?: unknown }, sender: Sender) => {
      const { provider, vaultId } = namedVault(providers, input.vaultId)
      const method = select(provider)
      if (!method) throw missing()
      return method.call(
        provider,
        vaultId,
        ...parse(input),
        ...parentArg(sender.activityId),
      )
    }
  }
  return {
    withResult: <I, A extends unknown[], R>(...op: Operation<I, A, R>) =>
      popupOnly(call(op)),
    command: <I, A extends unknown[]>(...op: Operation<I, A, void>) =>
      popupOnly.ack(call(op)),
  }
}

/** Code setup needs the provider for the site lookup as well as its setup method. */
export function codeSetupVault(providers: Providers, id: unknown) {
  const { vaultId, provider } = namedVault(providers, id)
  if (!provider.setUpCode) throw notEditable()
  return {
    vaultId,
    provider,
    setUpCode: provider.setUpCode.bind(provider, vaultId),
  }
}
