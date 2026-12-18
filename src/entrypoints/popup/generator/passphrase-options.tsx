import {
  CheckboxOption,
  NumberInput,
  OptionRow,
} from "@/components/keyward/generator-option-row"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { type PassphraseOptions, WORDS_MAX, WORDS_MIN } from "@/lib/generator"
import { t } from "@/lib/i18n"

/** A passphrase's word count, separator, capitals and number. */
export function PassphraseOptionsForm({
  options,
  onChange,
}: {
  options: PassphraseOptions
  onChange: (patch: Partial<PassphraseOptions>) => void
}) {
  return (
    <div>
      <OptionRow label={t("popup.generator.words")} labelId="gen-words">
        <Slider
          className="min-w-0 flex-1"
          aria-labelledby="gen-words"
          min={WORDS_MIN}
          max={WORDS_MAX}
          value={[options.words]}
          onValueChange={(next) =>
            onChange({
              words: Array.isArray(next) ? (next[0] ?? options.words) : next,
            })
          }
        />
        <NumberInput
          aria-labelledby="gen-words"
          className="w-14"
          min={WORDS_MIN}
          max={WORDS_MAX}
          value={options.words}
          onValueChange={(words) => onChange({ words })}
        />
      </OptionRow>
      <OptionRow label={t("popup.generator.separator")} htmlFor="gen-separator">
        <Input
          id="gen-separator"
          className="w-14 text-center font-mono"
          maxLength={1}
          spellCheck={false}
          value={options.separator}
          onChange={(event) => onChange({ separator: event.target.value })}
        />
      </OptionRow>
      <fieldset
        className="min-w-0 px-2 py-1.5"
        aria-label={t("popup.generator.options")}
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <CheckboxOption
            checked={options.capitalize}
            onChange={(capitalize) => onChange({ capitalize })}
            label={t("popup.generator.capitalize")}
          />
          <CheckboxOption
            checked={options.includeNumber}
            onChange={(includeNumber) => onChange({ includeNumber })}
            label={t("popup.generator.includeNumber")}
          />
        </div>
      </fieldset>
    </div>
  )
}
