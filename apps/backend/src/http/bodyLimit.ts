import * as Effect from "effect/Effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

export const MAX_BODY_BYTES = 1024 * 1024

const SELF_LIMITED =
  /^\/api\/(attachment-uploads|feedback\/intake|integrations\/github\/webhook|orgs\/[^/]+\/(project-imports|feedback\/attachments))(\?|$)/u

const reject = (status: number, error: string) =>
  Effect.succeed(
    HttpServerResponse.jsonUnsafe(
      { error },
      { status, headers: { "cache-control": "no-store" } }
    )
  )

export const BodyLimitLive = HttpRouter.middleware(
  (effect) =>
    HttpServerRequest.HttpServerRequest.use((request) => {
      if (SELF_LIMITED.test(request.url)) return effect
      const length = request.headers["content-length"]
      if (length === undefined) {
        return request.headers["transfer-encoding"] === undefined
          ? effect
          : reject(411, "Request body needs a Content-Length.")
      }
      return Number(length) > MAX_BODY_BYTES
        ? reject(413, "Request body is too large.")
        : effect
    }),
  { global: true }
)
