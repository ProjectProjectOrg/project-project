import * as Effect from "effect/Effect"
import type * as HttpBody from "effect/http/HttpBody"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import type * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"

const unsupported = (body: HttpBody.HttpBody): never => {
  throw new Error(`testHttpClient does not support ${body._tag} bodies`)
}

const webBody = (body: HttpBody.HttpBody) =>
  Match.valueTags(body, {
    Empty: () => undefined,
    Uint8Array: ({ body }) => body,
    FormData: ({ formData }) => formData,
    Raw: unsupported,
    Stream: unsupported
  })

const transportError = (
  request: HttpClientRequest.HttpClientRequest,
  cause: unknown
) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({ request, cause })
  })

export const testHttpClient = (
  handle: (request: Request) => Response | Promise<Response>
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url, signal) =>
      Effect.tryPromise({
        try: async () =>
          HttpClientResponse.fromWeb(
            request,
            await handle(
              new Request(url.href, {
                method: request.method,
                headers: request.headers,
                body: webBody(request.body),
                signal
              })
            )
          ),
        catch: (cause) => transportError(request, cause)
      })
    )
  )
