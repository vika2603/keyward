import { ArrowRightLeftIcon } from "lucide-react"
import { useState } from "react"
import { vaultInfoOfAccount } from "@/components/keyward/configured-vaults"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { BatchMigrateDialog } from "./batch-migrate-dialog"
import { Card, Option, Section } from "./parts"

/** Migrate folders between unlocked Bitwarden accounts. */
export function VaultToolsSection({
  accounts,
}: {
  accounts: readonly AccountSummary[]
}) {
  const unlocked = accounts
    .filter((account) => account.unlocked)
    .map(vaultInfoOfAccount)
  const [open, setOpen] = useState(false)

  if (accounts.length < 2) return null

  return (
    <>
      <Section title={t("options.vaults.tools.title")}>
        <Card>
          <Option
            name={t("options.vaults.migrate.name")}
            description={
              unlocked.length >= 2
                ? t("options.vaults.migrate.description")
                : t("options.vaults.tools.needTwoUnlocked")
            }
          >
            <Button
              variant="outline"
              size="sm"
              disabled={unlocked.length < 2}
              onClick={() => setOpen(true)}
            >
              <ArrowRightLeftIcon />
              {t("options.vaults.migrate.button")}
            </Button>
          </Option>
        </Card>
      </Section>
      <BatchMigrateDialog
        open={open}
        vaults={unlocked}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
