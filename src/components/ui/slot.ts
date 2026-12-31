import { cn } from "cn"
import { type ComponentProps, createElement, type ElementType } from "react"

/** A styled primitive keeps its own props, ref and children. Callers can override the slot or its classes. */
export function slot<T extends ElementType>(
  component: T,
  name: string,
  ...styles: string[]
) {
  function Slot(props: ComponentProps<T>) {
    const attributes = { "data-slot": name, ...props }
    if (styles.length) attributes.className = cn(...styles, props.className)
    return createElement(component, attributes)
  }
  Slot.displayName = name
  return Slot
}
