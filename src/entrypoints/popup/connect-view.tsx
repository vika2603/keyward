import { useEffect, useRef, useState } from "react"
import type { PairableVault } from "@/background/master-password"
import { ApplePairing } from "@/components/keyward/apple-pairing"
import {
  BitwardenUnlock,
  type PairVault,
} from "@/components/keyward/bitwarden-unlock"
import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import {
  accountIdOfVault,
  isBitwardenVault,
} from "@/lib/providers/bitwarden/vault-id"
import type { ProviderKind } from "@/lib/providers/types"
import { BackHeader, openConnectPage, useOpenOptions } from "./header"
import { useDraftLock } from "./use-draft-lock"

interface ConnectProps {
  kind: ProviderKind
  vaultId?: string
  onDone: () => void
}

interface ConnectViewProps extends ConnectProps {
  onBack: () => void
}

/**
 * A vault paired in place of the panel that asked for it, which stays as it is meanwhile. `pair`
 * settles once the vault is paired or the user goes back.
 */
function usePairingInPlace() {
  const [pairing, setPairing] = useState<{
    vault: PairableVault
    settle: (paired: boolean) => void
  } | null>(null)
  /** What had the focus when the pairing took the panel's place. */
  const focusedBefore = useRef<HTMLElement | null>(null)
  const pair: PairVault = (vault) => {
    const focused = document.activeElement
    focusedBefore.current = focused instanceof HTMLElement ? focused : null
    return new Promise((resolve) => setPairing({ vault, settle: resolve }))
  }
  const isPairing = pairing !== null
  useEffect(() => {
    // The panel shows again by now; hidden, nothing in it takes the focus.
    if (!isPairing) focusedBefore.current?.focus()
  }, [isPairing])
  const settle = (paired: boolean) => {
    pairing?.settle(paired)
    setPairing(null)
  }
  return { vault: pairing?.vault ?? null, pair, settle }
}

/**
 * Pairs Apple Passwords or unlocks one account, each on a page of its own. An unlock that goes by
 * a vault still to be paired shows that pairing first and goes on from where it stood.
 */
export function ConnectView({ onBack, ...props }: ConnectViewProps) {
  const pairing = usePairingInPlace()
  const back = pairing.vault ? () => pairing.settle(false) : onBack
  useDraftLock(APPLE_VAULT_ID, () => {
    if ((pairing.vault?.kind ?? props.kind) === "apple") back()
  })
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader bordered={false} onBack={back} />
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col justify-center-safe overflow-y-auto px-4 pb-12">
        {pairing.vault && (
          <ConnectPanel
            kind={pairing.vault.kind}
            vaultId={pairing.vault.vaultId}
            onDone={() => pairing.settle(true)}
          />
        )}
        <div hidden={pairing.vault !== null}>
          <ConnectPanel {...props} onPair={pairing.pair} />
        </div>
      </div>
    </div>
  )
}

/** The provider's own way to open its vaults. */
function ConnectPanel(props: ConnectProps & { onPair?: PairVault }) {
  const openOptions = useOpenOptions()
  switch (props.kind) {
    case "apple":
      return <ApplePairing onPaired={props.onDone} onSetUp={openConnectPage} />
    case "bitwarden": {
      const accountId =
        props.vaultId && isBitwardenVault(props.vaultId)
          ? accountIdOfVault(props.vaultId)
          : undefined
      return (
        <BitwardenUnlock
          initialAccountId={accountId}
          onUnlocked={props.onDone}
          onSignIn={() => openOptions("onboard")}
          onPair={props.onPair}
        />
      )
    }
    default: {
      const unknown: never = props.kind
      return unknown
    }
  }
}
