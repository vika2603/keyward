import { Fragment } from "react"

/**
 * Text that may wrap after each dot, so that a long host name breaks between its labels rather
 * than inside one. Its text content stays the same.
 */
export function BreakAfterDots({ text }: { text: string }) {
  return text.split(/(?<=\.)/).map((part, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: parts repeat; their position is their identity.
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}
