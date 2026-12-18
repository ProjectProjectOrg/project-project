import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import {
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer
} from "effect/http"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"

const SERVER_PATH = /^\/(api|mcp)(\/|\?|$)/u
const IMMUTABLE = "public, max-age=31536000, immutable"

const notFound = (request: HttpServerRequest.HttpServerRequest) =>
  new HttpServerError.HttpServerError({
    reason: new HttpServerError.RouteNotFound({ request })
  })

export const FrontendRouteLive = Layer.unwrap(
  Effect.gen(function* () {
    const root = yield* Config.option(Config.String("FRONTEND_DIR"))
    if (Option.isNone(root)) return Layer.empty
    const serve = yield* HttpStaticServer.make({
      root: root.value,
      index: undefined
    })
    const shell = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.provideService(
        serve,
        HttpServerRequest.HttpServerRequest,
        request.modify({ url: "/index.html" })
      )
    return HttpRouter.add(
      "GET",
      "/*",
      HttpServerRequest.HttpServerRequest.use((request) => {
        if (SERVER_PATH.test(request.url)) return Effect.fail(notFound(request))
        const isAsset = request.url.startsWith("/assets/")
        const missing = () =>
          isAsset ? Effect.fail(notFound(request)) : shell(request)
        return serve.pipe(
          Effect.catchReasons("HttpServerError", {
            RouteNotFound: missing,
            InternalError: missing
          }),
          Effect.map(
            HttpServerResponse.setHeader(
              "cache-control",
              isAsset ? IMMUTABLE : "no-cache"
            )
          )
        )
      })
    )
  })
)
