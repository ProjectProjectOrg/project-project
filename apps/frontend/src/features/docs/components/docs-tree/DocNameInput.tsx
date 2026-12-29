import { useState } from "react"

export function DocNameInput({
  label,
  current,
  initial,
  onSubmit,
  onCancel
}: Readonly<{
  label: string
  current: string
  initial: string
  onSubmit: (title: string) => void
  onCancel: () => void
}>) {
  const [title, setTitle] = useState(initial)
  return (
    <input
      aria-label={label}
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- the field opens because the user asked to rename the page
      autoFocus
      value={title}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setTitle(event.currentTarget.value)}
      onBlur={onCancel}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === "Escape") {
          event.preventDefault()
          onCancel()
        }
        if (event.key === "Enter") {
          event.preventDefault()
          const trimmed = title.trim()
          if (trimmed === "" || trimmed === current) onCancel()
          else onSubmit(trimmed)
        }
      }}
      className="min-w-0 flex-1 bg-transparent text-body font-semibold outline-none"
    />
  )
}
