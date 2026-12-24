import { HistoryIcon } from "lucide-react"
import type { ReactNode } from "react"
import { PasswordOptionsForm } from "@/components/keyward/password-options"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useForwardingServices } from "@/hooks/use-forwarding-services"
import { type GeneratorKind, needsSymbols } from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import { BackHeader } from "../header"
import { GeneratedValueCard } from "./generated-value-card"
import { PassphraseOptionsForm } from "./passphrase-options"
import { PasswordRuleMenu } from "./password-rule-menu"
import { useGeneratorState } from "./use-generator-state"
import { UsernameOptionsForm } from "./username-options"

const KINDS: [GeneratorKind, MessageKey][] = [
  ["password", "popup.generator.kind.password"],
  ["passphrase", "popup.generator.kind.passphrase"],
  ["username", "popup.generator.kind.username"],
]

function GeneratorHeader({
  onBack,
  onHistory,
  children,
}: {
  onBack: () => void
  onHistory: () => void
  children?: ReactNode
}) {
  return (
    <BackHeader
      bordered={false}
      focusTitle
      title={t("popup.generator.title")}
      onBack={onBack}
    >
      {children}
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        aria-label={t("popup.history.title")}
        title={t("popup.history.title")}
        onClick={onHistory}
      >
        <HistoryIcon />
      </Button>
    </BackHeader>
  )
}

/** Generates passwords, passphrases and usernames; the shown values last for the browser session. */
export function GeneratorView({
  onBack,
  onHistory,
}: {
  onBack: () => void
  onHistory: () => void
}) {
  const generator = useGeneratorState()
  const forwarding =
    generator?.kind === "username" &&
    generator.choices.username.type === "forwarded"
  const services = useForwardingServices(forwarding)
  // The saved options load from storage at once; the view waits for them rather than show defaults.
  if (!generator)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <GeneratorHeader onBack={onBack} onHistory={onHistory} />
      </div>
    )

  const { kind, choices } = generator
  const ready = services.includes(choices.username.forwardingService)
  const usernameType = choices.username.type
  let missingInputHint: string | null = null
  if (kind === "password" && needsSymbols(generator.passwordOptions))
    missingInputHint = "—"
  else if (kind === "username" && usernameType === "plusEmail")
    missingInputHint = t("popup.generator.needEmail")
  else if (kind === "username" && usernameType === "catchAll")
    missingInputHint = t("popup.generator.needDomain")
  const awaitingAlias = forwarding && !generator.value

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <GeneratorHeader onBack={onBack} onHistory={onHistory}>
        {kind === "password" && (
          <PasswordRuleMenu profile={generator.profile} />
        )}
      </GeneratorHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
        <Tabs
          value={kind}
          onValueChange={(next) => generator.chooseKind(next as GeneratorKind)}
        >
          <TabsList
            className="w-full"
            aria-label={t("popup.generator.kindsLabel")}
          >
            {KINDS.map(([value, label]) => (
              <TabsTrigger key={value} value={value}>
                {t(label)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {!awaitingAlias && (
          <GeneratedValueCard
            kind={kind}
            value={generator.value}
            missingInputHint={missingInputHint}
            onRegenerate={
              forwarding && !ready ? undefined : generator.regenerate
            }
            busy={forwarding && generator.generatingAlias}
          />
        )}
        <div className="shrink-0 border-t pt-2">
          {kind === "password" && (
            <fieldset className="min-w-0" disabled={generator.profile.busy}>
              <PasswordOptionsForm
                options={generator.passwordOptions}
                onChange={generator.updatePasswordOptions}
              />
            </fieldset>
          )}
          {kind === "passphrase" && (
            <PassphraseOptionsForm
              options={choices.passphrase}
              onChange={generator.updatePassphrase}
            />
          )}
          {kind === "username" && (
            <UsernameOptionsForm
              options={choices.username}
              awaitingAlias={awaitingAlias}
              generatingAlias={generator.generatingAlias}
              services={services}
              onChange={generator.updateUsername}
              onGenerateAlias={() => void generator.generateForwardedAlias()}
            />
          )}
        </div>
      </div>
    </div>
  )
}
