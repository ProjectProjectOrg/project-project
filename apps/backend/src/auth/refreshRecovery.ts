import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

export const REFRESH_REUSE_SECONDS = 7 * 24 * 60 * 60

const MAX_CATCH_UP_HOPS = 10
const RETRY_AFTER_MS = [100, 300, 600]

const decodeReply = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ error: Schema.String }),
    Schema.Struct({ expires_in: Schema.Finite, refresh_token: Schema.String })
  ])
)

type Handler = (request: Request) => Promise<Response>

const refreshForm = async (request: Request) => {
  if (request.method !== "POST" || request.headers.has("dpop")) return null
  if (!new URL(request.url).pathname.endsWith("/oauth2/token")) return null
  const form = new URLSearchParams(await request.clone().text())
  return form.get("grant_type") === "refresh_token" ? form : null
}

const replyOf = async (response: Response) =>
  Option.getOrNull(
    decodeReply(
      await response
        .clone()
        .json()
        .catch(() => null)
    )
  )

const lostRace = async (response: Response) => {
  if (response.status !== 400) return false
  const reply = await replyOf(response)
  return reply !== null && "error" in reply && reply.error === "invalid_grant"
}

const settleRace = async (handler: Handler, request: Request) => {
  let response = await handler(request.clone())
  for (const delay of RETRY_AFTER_MS) {
    if (!(await lostRace(response))) break
    await Effect.runPromise(Effect.sleep(delay))
    response = await handler(request.clone())
  }
  return response
}

const supersededBy = async (response: Response) => {
  if (response.status !== 200) return null
  const reply = await replyOf(response)
  return reply !== null && "refresh_token" in reply && reply.expires_in <= 0
    ? reply.refresh_token
    : null
}

const presenting = (
  request: Request,
  form: URLSearchParams,
  refreshToken: string
) => {
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  const body = new URLSearchParams(form)
  body.set("refresh_token", refreshToken)
  return new Request(request.url, { method: "POST", headers, body })
}

export const recoverRefresh =
  (handler: Handler) => async (request: Request) => {
    const form = await refreshForm(request)
    if (form === null) return handler(request)
    let response = await settleRace(handler, request)
    for (let hop = 0; hop < MAX_CATCH_UP_HOPS; hop += 1) {
      const next = await supersededBy(response)
      if (next === null) break
      response = await settleRace(handler, presenting(request, form, next))
    }
    return response
  }
