import * as React from "react"
import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-40 rounded-soft border border-line-control bg-paper px-2.5 type-body text-text-1 shadow-control transition-[border-color,box-shadow] duration-120 ease-step outline-none placeholder:text-text-3 hover:border-line-control-hover disabled:pointer-events-none disabled:bg-(--surface-disabled) disabled:text-text-disabled pointer-coarse:text-base",
        "focus-visible:border-ink focus-visible:shadow-halo focus-visible:outline-none",
        "aria-invalid:border-fail-line",
        className
      )}
      {...props}
    />
  )
}

export { Input }
