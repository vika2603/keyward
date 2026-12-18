import { RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"

/** Leave a way back to the list after the error toast has timed out. */
export function RetryLoad({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-full items-center justify-center">
      <Button variant="outline" onClick={onRetry}>
        <RefreshCwIcon />
        {t("common.retry")}
      </Button>
    </div>
  )
}
