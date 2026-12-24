import { ApplePairing } from "@/components/keyward/apple-pairing"
import { BitwardenUnlock } from "@/components/keyward/bitwarden-unlock"
import {
  accountIdOfVault,
  isBitwardenVault,
} from "@/lib/providers/bitwarden/vault-id"
import type { ProviderKind } from "@/lib/providers/types"
import { BackHeader, openConnectPage, openOptions } from "./header"

interface ConnectProps {
  kind: ProviderKind
  vaultId?: string
  onDone: () => void
}

interface ConnectViewProps extends ConnectProps {
  onBack: () => void
}

/** Pairs Apple Passwords or unlocks one account, each on a page of its own. */
export function ConnectView({ onBack, ...props }: ConnectViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader bordered={false} onBack={onBack} />
      <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-4 pb-12">
        <ConnectPanel {...props} />
      </div>
    </div>
  )
}

/** The provider's own way to open its vaults. */
function ConnectPanel({ kind, vaultId, onDone }: ConnectProps) {
  switch (kind) {
    case "apple":
      return <ApplePairing onPaired={onDone} onSetUp={openConnectPage} />
    case "bitwarden": {
      const accountId =
        vaultId && isBitwardenVault(vaultId)
          ? accountIdOfVault(vaultId)
          : undefined
      return (
        <BitwardenUnlock
          initialAccountId={accountId}
          onUnlocked={onDone}
          onSignIn={() => openOptions("onboard")}
        />
      )
    }
    default: {
      const unknown: never = kind
      return unknown
    }
  }
}
