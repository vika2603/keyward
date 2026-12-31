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
export function FormField(props: {
  label: string
  htmlFor?: string
  size?: keyof typeof NAME_CLASSES
  children: ReactNode
}) {
  const { size = "default" } = props
  const titleId = useId()
  // The popup's labels sit on one tight line, closer to their controls than Field's own.
  const nameClass = NAME_CLASSES[size]
  return (
    <Field aria-labelledby={props.htmlFor ? undefined : titleId}>
      {props.htmlFor ? (
        <FieldLabel htmlFor={props.htmlFor} className={nameClass}>
          {props.label}
        </FieldLabel>
      ) : (
        <FieldTitle id={titleId} className={nameClass}>
          {props.label}
        </FieldTitle>
      )}
      {props.children}
    </Field>
  )
}

/** Why a form's action failed, in the popup's small type; nothing while there is no message. */
export function FormError(props: {
  /** For the field it concerns to point at with `aria-describedby`. */
  id?: string
  className?: string
  children: string | null
}) {
  return (
    <FieldError id={props.id} className={cn("text-xs", props.className)}>
      {props.children}
    </FieldError>
  )
}

/** A local submit handles Enter and button activation without navigating the extension page. */
export function ActionForm({
  onSubmit,
  ...props
}: Omit<React.ComponentProps<"form">, "onSubmit"> & {
  onSubmit: () => unknown
}) {
  return (
    <form
      {...props}
      onSubmit={(event) => {
        event.preventDefault()
        void onSubmit()
      }}
    />
  )
}
