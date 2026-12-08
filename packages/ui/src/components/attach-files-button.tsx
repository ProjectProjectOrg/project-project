import { ATTACHMENT_CONTENT_TYPES } from "@pp/shared"
import { useEffect, useEffectEvent, useRef } from "react"

import { Button } from "./button"
import { Paperclip } from "./icons"

export function AttachFilesButton({
  label,
  onOpen,
  onFiles
}: Readonly<{
  label: string
  onOpen?: () => void
  onFiles: (files: ReadonlyArray<File>) => void
}>) {
  const inputRef = useRef<HTMLInputElement>(null)
  const cancel = useEffectEvent(() => onFiles([]))

  useEffect(() => {
    const input = inputRef.current
    input?.addEventListener("cancel", cancel)
    return () => input?.removeEventListener("cancel", cancel)
  }, [])
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="square-7"
        aria-label={label}
        title={label}
        onClick={() => {
          onOpen?.()
          inputRef.current?.click()
        }}
      >
        <Paperclip className="size-4" strokeWidth={1.75} />
      </Button>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        accept={ATTACHMENT_CONTENT_TYPES.join(",")}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])])
          event.target.value = ""
        }}
      />
    </>
  )
}
