import { Fragment } from "react"

/**
 * A run of text without spaces, such as a host name, whose labels each stay on one line where
 * they fit: a line breaks after a dot rather than at a hyphen inside a label. A label longer than
 * the line still wraps within it.
 */
function DottedRun({ run }: { run: string }) {
  return run.split(/(?<=\.)/).map((label, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: labels repeat; their position is their identity.
    <Fragment key={index}>
      {index > 0 && <wbr />}
      <span className="inline-block max-w-full [overflow-wrap:anywhere]">
        {label}
      </span>
    </Fragment>
  ))
}

/**
 * Text that may wrap after each dot, so that a long host name breaks between its labels rather
 * than inside one. Spaces stay ordinary break opportunities, and the text content stays the same.
 */
export function BreakAfterDots({ text }: { text: string }) {
  return text.split(/(\s+)/).map((run, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: runs repeat; their position is their identity.
    <Fragment key={index}>
      {run.includes(".") ? <DottedRun run={run} /> : run}
    </Fragment>
  ))
}
