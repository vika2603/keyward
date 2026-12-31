import { Input as InputPrimitive } from "@base-ui/react/input"
import { slot } from "./slot"

const textField =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50"

export const Input: React.ComponentType<React.ComponentProps<"input">> = slot(
  InputPrimitive,
  "input",
  textField,
  "h-8 py-1 file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground disabled:pointer-events-none",
)
export const Textarea = slot(
  "textarea",
  "textarea",
  textField,
  "resize-y py-1.5",
)
