import { MCP_APP_MIME_TYPE, TICKETS_APP_URI } from "@pp/shared"
import { McpServer } from "effect/ai"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"

const CARD_APP_URL_PLACEHOLDER = "https://pp-app-url.invalid"

const AVATAR_ORIGINS = [
  "https://avatars.githubusercontent.com",
  "https://*.googleusercontent.com"
]

export const TicketsAppLive = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const frontendDir = yield* Config.String("FRONTEND_DIR").pipe(
      Config.withDefault("apps/frontend/dist")
    )
    const appUrl = yield* Config.String("BETTER_AUTH_URL").pipe(
      Config.withDefault("http://localhost:5173")
    )
    const file = path.join(frontendDir, "mcp-card", "tickets.html")
    return McpServer.resource({
      uri: TICKETS_APP_URI,
      name: "Tickets",
      description: "Shows tickets as cards in the conversation.",
      mimeType: MCP_APP_MIME_TYPE,
      content: fs.readFileString(file).pipe(
        Effect.map((html) => ({
          contents: [
            {
              uri: TICKETS_APP_URI,
              mimeType: MCP_APP_MIME_TYPE,
              text: html.replaceAll(CARD_APP_URL_PLACEHOLDER, appUrl),
              _meta: { ui: { csp: { resourceDomains: AVATAR_ORIGINS } } }
            }
          ]
        }))
      )
    })
  })
)
