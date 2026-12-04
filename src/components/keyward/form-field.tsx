import { type ReactNode, useId } from "react"
import {
  Field,
  FieldError,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { cn } from "@/lib/utils"

/** Field names at the popup's size, and smaller and muted for cards that sit over a page. */
const NAME_CLASSES = {
  default: "leading-none",
  sm: "text-xs leading-none text-muted-foreground",
}

/**
 * A field of the popup's forms: its name over its control. A name with `htmlFor` labels that
 * control; without it, the name titles the group of controls below.
 */
export function FormField({
  label,
  htmlFor,
  size = "default",
  children,
}: {
  label: string
  htmlFor?: string
  size?: keyof typeof NAME_CLASSES
  children: ReactNode
}) {
  const titleId = useId()
  // The popup's labels sit on one tight line, closer to their controls than Field's own.
  const nameClass = NAME_CLASSES[size]
  return (
    <Field aria-labelledby={htmlFor ? undefined : titleId}>
      {htmlFor ? (
        <FieldLabel htmlFor={htmlFor} className={nameClass}>
          {label}
        </FieldLabel>
      ) : (
        <FieldTitle id={titleId} className={nameClass}>
          {label}
        </FieldTitle>
      )}
      {children}
    </Field>
  )
}

/** Why a form's action failed, in the popup's small type; nothing while there is no message. */
export function FormError({
  id,
  className,
  children,
}: {
  /** For the field it concerns to point at with `aria-describedby`. */
  id?: string
  className?: string
  children: string | null
}) {
  return (
    <FieldError id={id} className={cn("text-xs", className)}>
      {children}
    </FieldError>
  )
}
