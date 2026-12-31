import hljs from "highlight.js/lib/core"
import jsonLanguage from "highlight.js/lib/languages/json"
import { useMemo } from "react"
import "./json.css"

hljs.registerLanguage("json", jsonLanguage)

export function JsonCode(props: {
  value: unknown
  direction?: "request" | "response"
}) {
  const markup = useMemo(
    () =>
      hljs.highlight(JSON.stringify(props.value, null, 2), { language: "json" })
        .value,
    [props.value],
  )
  return (
    <code
      data-direction={props.direction}
      className="debug-json"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: highlight.js escapes the serialized JSON.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  )
}
