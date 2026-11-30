import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-soft type-label whitespace-nowrap select-none transition-[background,box-shadow,color] duration-120 ease-step outline-none active:scale-[0.98] active:duration-60 motion-reduce:active:scale-100 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // Ink key: one per view.
        default: "text-paper bg-(image:--key-primary-body) shadow-key hover:bg-(image:--key-primary-body-hover) disabled:opacity-40",
        // A fail edge and fail text, never a red fill.
        destructive: "bg-paper text-fail-text shadow-[inset_0_0_0_1px_var(--fail-line),var(--elev-control)] hover:bg-hover disabled:text-text-disabled",
        outline: "bg-paper text-text-1 shadow-[inset_0_0_0_1px_var(--line-control),var(--elev-control)] hover:shadow-[inset_0_0_0_1px_var(--line-control-hover),var(--elev-control)] disabled:text-text-disabled",
        secondary: "bg-(--button-secondary) text-text-1 shadow-control hover:bg-(--button-secondary-hover) disabled:text-text-disabled",
        ghost: "text-text-1 hover:bg-hover disabled:text-text-disabled",
        link: "h-auto! px-0! text-text-1 underline decoration-line-control-hover underline-offset-4 hover:decoration-ink",
      },
      size: {
        default: "h-8 px-3",
        xs: "h-6 gap-1 rounded-inner px-2 type-label-sm [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 px-2.5",
        lg: "h-11 px-5 text-base",
        icon: "size-8",
        "icon-xs": "size-6 rounded-inner [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-7",
        "icon-lg": "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
