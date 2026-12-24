import { MCP_APP_MIME_TYPE, MCP_INSTRUCTIONS, Tools } from "@pp/shared"
import { McpProtocol, McpServer } from "effect/ai"
import * as Layer from "effect/Layer"

import { ToolHandlersLive } from "../tools/handlers"
import { McpAuthMiddlewareLive } from "./McpAuth"
import { TicketsAppLive } from "./TicketsApp"

export const McpLive = McpServer.layerHttp({
  name: "projectproject",
  version: "0.1.0",
  path: "/mcp",
  protocols: [
    McpProtocol.v2026_07_28,
    McpProtocol.v2025_11_25,
    McpProtocol.v2025_06_18
  ],
  instructions: MCP_INSTRUCTIONS,
  extensions: {
    "io.modelcontextprotocol/ui": { mimeTypes: [MCP_APP_MIME_TYPE] }
  },
  registrations: Layer.mergeAll(McpServer.toolkit(Tools), TicketsAppLive)
}).pipe(
  Layer.provide(ToolHandlersLive),
  Layer.provide(McpAuthMiddlewareLive),
  Layer.orDie
)
