import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { useEffect, useState } from "react"

import { notify, onNotification, type Params, request } from "../lib/bridge"
import { decodeToolResult, type ToolResult } from "../lib/toolResult"

const HostContext = Schema.Struct({
  theme: Schema.optional(Schema.Literals(["light", "dark"])),
  styles: Schema.optional(
    Schema.Struct({
      variables: Schema.optional(
        Schema.Record(Schema.String, Schema.NullOr(Schema.String))
      )
    })
  ),
  containerDimensions: Schema.optional(
    Schema.Struct({
      height: Schema.optional(Schema.Finite),
      maxHeight: Schema.optional(Schema.Finite)
    })
  )
})

const decodeHostContext = Schema.decodeUnknownOption(HostContext)

const decodeInitializeResult = Schema.decodeUnknownOption(
  Schema.Struct({ hostContext: Schema.optional(HostContext) })
)

const Scope = Schema.Struct({
  orgSlug: Schema.String,
  projectSlug: Schema.String
})

export type Scope = typeof Scope.Type

const decodeToolInput = Schema.decodeUnknownOption(
  Schema.Struct({ arguments: Schema.Unknown })
)

const decodeScope = Schema.decodeUnknownOption(Scope)

const HOST_FONTS = ["--font-sans", "--font-mono"] as const

const applyHostContext = (context: typeof HostContext.Type) => {
  if (context.theme !== undefined) {
    document.documentElement.classList.toggle("dark", context.theme === "dark")
    document.documentElement.style.colorScheme = context.theme
  }
  for (const name of HOST_FONTS) {
    const value = context.styles?.variables?.[name]
    if (value) document.documentElement.style.setProperty(name, value)
  }
  const size = context.containerDimensions
  const maxHeight = size?.maxHeight ?? size?.height
  if (maxHeight !== undefined)
    document.documentElement.style.setProperty(
      "--card-max-height",
      `${maxHeight}px`
    )
}

const reportSize = () => {
  const observer = new ResizeObserver(() => {
    const { width, height } = document.documentElement.getBoundingClientRect()
    notify("ui/notifications/size-changed", {
      width: Math.ceil(width),
      height: Math.ceil(height)
    })
  })
  observer.observe(document.documentElement)
}

export type ToolCall = Readonly<{
  args: unknown
  scope: Scope | null
  result: ToolResult | null
}>

export const useToolCall = () => {
  const [call, setCall] = useState<ToolCall>({
    args: null,
    scope: null,
    result: null
  })
  useEffect(() => {
    onNotification("ui/notifications/tool-input", decodeToolInput, (input) =>
      setCall((current) => ({
        ...current,
        args: input.arguments,
        scope: Option.getOrNull(decodeScope(input.arguments))
      }))
    )
    onNotification("ui/notifications/tool-result", decodeToolResult, (result) =>
      setCall((current) => ({ ...current, result }))
    )
    onNotification(
      "ui/notifications/host-context-changed",
      decodeHostContext,
      applyHostContext
    )
    void request(
      "ui/initialize",
      {
        appInfo: { name: "ProjectProject tickets", version: "1.0.0" },
        appCapabilities: {},
        protocolVersion: "2026-01-26"
      },
      decodeInitializeResult
    ).then((init) => {
      const context = Option.flatMapNullishOr(
        init,
        (value) => value.hostContext
      )
      Option.map(context, applyHostContext)
      notify("ui/notifications/initialized", {})
      reportSize()
    })
  }, [])
  return call
}

export const callTool = (name: string, args: Params) =>
  request("tools/call", { name, arguments: args }, decodeToolResult)

export const openLink = (url: string) =>
  request("ui/open-link", { url }, Option.some)

export const sendMessage = (text: string) =>
  request(
    "ui/message",
    { role: "user", content: [{ type: "text", text }] },
    Option.some
  )
