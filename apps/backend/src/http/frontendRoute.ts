import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import {
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
  Mime
} from "effect/http"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"

const IMMUTABLE = "public, max-age=31536000, immutable"

const ENCODINGS = [
  { name: "br", extension: ".br" },
  { name: "gzip", extension: ".gz" }
] as const

type Serve = Effect.Success<ReturnType<typeof HttpStaticServer.make>>

const precompressed = (serve: Serve) =>
  HttpServerRequest.HttpServerRequest.use((request) => {
    const accepted = request.headers["accept-encoding"] ?? ""
    const pathname = request.url.split("?")[0] ?? request.url
    const plain = serve.pipe(
      Effect.map(HttpServerResponse.setHeader("vary", "Accept-Encoding"))
    )
    const encoding = ENCODINGS.find(({ name }) => accepted.includes(name))
    if (encoding === undefined) return plain
    return serve.pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        request.modify({ url: `${pathname}${encoding.extension}` })
      ),
      Effect.map(
        HttpServerResponse.setHeaders({
          "content-encoding": encoding.name,
          "content-type": Option.getOrElse(
            Mime.getType(pathname),
            () => "application/octet-stream"
          ),
          vary: "Accept-Encoding"
        })
      ),
      Effect.catchReason("HttpServerError", "RouteNotFound", () => plain)
    )
  })

const notFound = (request: HttpServerRequest.HttpServerRequest) =>
  new HttpServerError.HttpServerError({
    reason: new HttpServerError.RouteNotFound({ request })
  })

export const FrontendRouteLive = Layer.unwrap(
  Effect.gen(function* () {
    const root = yield* Config.option(Config.String("FRONTEND_DIR"))
    if (Option.isNone(root)) return Layer.empty
    const assets = yield* HttpStaticServer.make({
      root: root.value,
      cacheControl: IMMUTABLE
    })
    const pages = yield* HttpStaticServer.make({
      root: root.value,
      cacheControl: "no-cache"
    })
    return Layer.mergeAll(
      HttpRouter.add("GET", "/assets/*", precompressed(assets)),
      HttpRouter.add(
        "GET",
        "/*",
        HttpServerRequest.HttpServerRequest.use((request) =>
          request.url.startsWith("/api/")
            ? Effect.fail(notFound(request))
            : pages.pipe(
                Effect.catchReason("HttpServerError", "RouteNotFound", () =>
                  Effect.provideService(
                    pages,
                    HttpServerRequest.HttpServerRequest,
                    request.modify({ url: "/index.html" })
                  )
                )
              )
        )
      )
    )
  })
)
