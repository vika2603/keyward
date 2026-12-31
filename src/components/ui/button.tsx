import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { LoaderCircleIcon } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-accent text-accent-foreground hover:bg-accent-hover active:bg-accent-pressed disabled:bg-muted disabled:text-muted-foreground",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-red-800 hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:text-red-200 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-brand-ink underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

function Button({
  actionLabel,
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /** Share a button's tooltip and accessible name when the wording is identical. */
    actionLabel?: string
  }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...(actionLabel !== undefined && {
        title: actionLabel,
        "aria-label": actionLabel,
      })}
      {...props}
    />
  )
}

export { Button }

type ButtonProps = ComponentProps<typeof Button>

export function ToolButton(props: Omit<ButtonProps, "type" | "variant">) {
  return <Button type="button" variant="ghost" size="icon-sm" {...props} />
}

/**
 * An action among fields or lines of text. It has no fill of its own, not even while hovered, so
 * its icon or text starts exactly where they do.
 */
export function InlineButton({
  className,
  ...props
}: Omit<ButtonProps, "variant" | "size" | "className"> & {
  className?: string
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className={cn(
        "-ml-px px-0 text-foreground hover:text-brand-ink hover:no-underline",
        className,
      )}
      {...props}
    />
  )
}

/**
 * A button whose action runs in the background, with a spinner in place of its `icon`, or before
 * its label, while `busy`. While busy it ignores clicks and form submission but keeps the focus,
 * so a keyboard user stays on it through the run and after a failure.
 */
export function BusyButton({
  busy,
  icon,
  disabled,
  className,
  children,
  ...props
}: ButtonProps & { busy: boolean; icon?: ReactNode }) {
  return (
    <Button
      disabled={busy || disabled}
      focusableWhenDisabled={busy}
      aria-busy={busy || undefined}
      // Without the disabled attribute, the button's own disabled style does not apply.
      className={cn(
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {busy ? (
        <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
      ) : (
        icon
      )}
      {children}
    </Button>
  )
}
