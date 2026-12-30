import type { ThemedToken } from "@pierre/diffs"
import { cn } from "@pp/ui/lib/utils"
import * as Predicate from "effect/Predicate"
import { useEffect, useState, type ComponentProps } from "react"

import { guessLanguage, tokenizeLine } from "./highlighter"

const textOf = (children: ComponentProps<"code">["children"]) =>
  Predicate.isString(children) ? children : null

export function InlineCode({
  className,
  children,
  ...props
}: ComponentProps<"code">) {
  const text = textOf(children)
  const [tokens, setTokens] = useState<ReadonlyArray<ThemedToken> | null>(null)

  useEffect(() => {
    if (text === null) return undefined
    let cancelled = false
    void tokenizeLine(text, guessLanguage(text)).then((next) => {
      if (!cancelled) setTokens(next)
    })
    return () => {
      cancelled = true
    }
  }, [text])

  return (
    <code
      className={cn(
        "gallery-inline-code inline-chip rounded-md surface-2 px-1.5 py-0.5 font-mono text-body",
        className
      )}
      {...props}
    >
      {tokens === null
        ? children
        : tokens.map((token) => (
            <span key={token.offset} style={token.htmlStyle}>
              {token.content}
            </span>
          ))}
    </code>
  )
}
