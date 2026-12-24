import { ArrowRightLeftIcon, DownloadIcon, ShieldCheckIcon } from "lucide-react"
import { useState } from "react"
import { vaultInfoOfAccount } from "@/components/keyward/configured-vaults"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { BatchMigrateDialog } from "./batch-migrate-dialog"
import { ExportBackupDialog } from "./export-backup-dialog"
import { Card, Option, Section } from "./parts"
import { VerifyBackupDialog } from "./verify-backup-dialog"

/** Backup and batch folder migration tools for unlocked Bitwarden accounts. */
export function VaultToolsSection({
  accounts,
}: {
  accounts: readonly AccountSummary[]
}) {
  const unlocked = accounts
    .filter((account) => account.unlocked)
    .map(vaultInfoOfAccount)
  const [tool, setTool] = useState<"export" | "verify" | "migrate" | null>(null)
  const close = () => setTool(null)

  if (accounts.length === 0) return null

  return (
    <>
      <Section title={t("options.vaults.tools.title")}>
        <Card>
          <Option
            name={t("options.vaults.backup.name")}
            description={
              unlocked.length > 0
                ? t("options.vaults.backup.description")
                : t("options.vaults.tools.needUnlocked")
            }
          >
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setTool("verify")}
              >
                <ShieldCheckIcon />
                {t("options.vaults.backup.verify")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={unlocked.length === 0}
                onClick={() => setTool("export")}
              >
                <DownloadIcon />
                {t("options.vaults.backup.export")}
              </Button>
            </div>
          </Option>
          {accounts.length >= 2 && (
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
                onClick={() => setTool("migrate")}
              >
                <ArrowRightLeftIcon />
                {t("options.vaults.migrate.button")}
              </Button>
            </Option>
          )}
        </Card>
      </Section>
      <ExportBackupDialog
        open={tool === "export"}
        vaults={unlocked}
        onClose={close}
      />
      <VerifyBackupDialog open={tool === "verify"} onClose={close} />
      <BatchMigrateDialog
        open={tool === "migrate"}
        vaults={unlocked}
        onClose={close}
      />
    </>
  )
}
