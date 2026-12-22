import type { PasswordHints } from "@/lib/password-rules"

// Only inspect a short description attached to the password. Never send page text to the worker.
function description(field: HTMLInputElement) {
  const parts = [field.title, field.placeholder]
  const tree = field.getRootNode()
  const root = tree instanceof ShadowRoot ? tree : field.ownerDocument
  if (field.hasAttribute("aria-describedby")) {
    const ids =
      field.getAttribute("aria-describedby")?.split(/\s+/).slice(0, 4) ?? []
    for (const id of ids) {
      const element = root.getElementById(id)
      if (element && !element.matches("input,textarea,select"))
        parts.push(element.textContent?.slice(0, 512) ?? "")
    }
  }
  const hint = field.nextElementSibling
  if (
    hint?.matches("small,p,ul,span,div") &&
    !hint.querySelector("input,textarea,select,button") &&
    !hint.closest("[hidden],[aria-hidden=true]")
  )
    parts.push(hint.textContent?.slice(0, 512) ?? "")
  return parts.join(" ").slice(0, 1024).replace(/\s+/g, " ").toLowerCase()
}

export function passwordHints(
  field: HTMLInputElement,
): PasswordHints | undefined {
  // Recognize a small literal grammar. Never execute a page's pattern.
  const pattern = field
    .getAttribute("pattern")
    ?.slice(0, 128)
    .match(/^\^?(\.|\[(?:a-zA-Z|A-Za-z)0-9\])\{(\d{1,3}),(\d{1,3})\}\$?$/)
  const text = description(field)
  const range = text.match(
    /(?:^|[^\d])(\d{1,3})\s*(?:[-–—~～至]|to)\s*(\d{1,3})\s*(?:characters?\b|位|个?字符)/,
  )
  const minimum = text.match(
    /(?:at least|minimum(?: of)?|至少|最少|不少于)\s*(\d{1,3})\s*(?:characters?\b|位|个?字符)/,
  )
  const maximum = text.match(
    /(?:at most|maximum(?: of)?|up to|最多|不超过)\s*(\d{1,3})\s*(?:characters?\b|位|个?字符)/,
  )
  const min = Number(pattern?.[2] ?? range?.[1] ?? minimum?.[1]) || undefined
  const max = Number(pattern?.[3] ?? range?.[2] ?? maximum?.[1]) || undefined
  const excluded = text
    .match(
      /(?:must not contain|cannot (?:contain|include)|forbidden (?:symbols|characters)|不允许包含|不能包含|禁止使用|不得含有|不可包含)\s*[:：]?\s*([!-/:-@[-`{-~]{1,32})(?=\s|$|。)/,
    )?.[1]
    ?.replace(/[.,;]+$/, "")
  const optionalSymbols =
    /no (?:symbols?|special characters?) (?:are )?(?:needed|required)|无需(?:包含|使用)?(?:特殊字符|符号)/.test(
      text,
    )
  const alphanumeric =
    pattern?.[1]?.startsWith("[") ||
    (!optionalSymbols &&
      /\bno (?:symbols?|special characters?)\b|letters and (?:numbers|digits) only|(?:不能|不得|不允许|禁止|不可|不)(?:包含|使用|含有|含)?(?:特殊字符|符号|标点)|仅(?:限|允许)?(?:英文字母|字母)和数字/.test(
        text,
      ))
  const required =
    /(?:must (?:include|contain)|at least (?:one|1)|必须(?:包含|含有)|至少(?:包含|含有))([^.;。；]{1,120})/.exec(
      text,
    )?.[1] ?? ""
  const definite = !/\bor\b|optional|或者|任意|种|或/.test(required)
  const upper = definite && /upper[ -]?case|capital letter|大写/.test(required)
  const lower = definite && /lower[ -]?case|小写/.test(required)
  const digits = definite && /\bdigits?\b|\bnumbers?\b|数字/.test(required)
  const symbols =
    definite &&
    /\bsymbols?\b|special character|特殊字符|符号/.test(required) &&
    !alphanumeric &&
    !optionalSymbols
  if (
    !excluded &&
    !min &&
    !max &&
    !alphanumeric &&
    !upper &&
    !lower &&
    !digits &&
    !symbols
  )
    return
  return {
    min,
    max,
    ...(excluded ? { excluded } : {}),
    alphanumeric: !!alphanumeric,
    upper,
    lower,
    digits,
    symbols,
  }
}
