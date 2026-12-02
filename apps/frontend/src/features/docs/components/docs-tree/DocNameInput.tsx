import { SidebarNote } from "@pp/ui/sidebar"
import { useState, type ReactNode } from "react"

export function DocNameInput({
  icon,
  label,
  initial,
  error,
  onSubmit,
  onCancel
}: Readonly<{
  icon: ReactNode
  label: string
  initial: string
  error: string | null
  onSubmit: (name: string) => void
  onCancel: () => void
}>) {
  const [name, setName] = useState(initial)
  return (
    <div className="relative z-10 mb-px">
      <div className="flex h-8 items-center gap-2.5 rounded-lg bg-hover px-2.5 [corner-shape:var(--button-corner)]">
        <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
          {icon}
        </span>
        <input
          aria-label={label}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the field opens because the user asked to name something
          autoFocus
          value={name}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setName(event.currentTarget.value)}
          onBlur={onCancel}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              onCancel()
            }
            if (event.key === "Enter") {
              event.preventDefault()
              const trimmed = name.trim()
              if (trimmed === "" || trimmed === initial) onCancel()
              else onSubmit(trimmed)
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-body outline-none"
        />
      </div>
      {error === null ? null : <SidebarNote tone="error">{error}</SidebarNote>}
    </div>
  )
}
