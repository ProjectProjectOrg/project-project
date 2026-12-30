import { ToolFailure } from "@pp/shared"
import * as Effect from "effect/Effect"
import {
  HttpClient,
  type HttpClientRequest,
  HttpClientResponse
} from "effect/http"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

export type Answer = (
  url: URL,
  request: HttpClientRequest.HttpClientRequest
) => Response

export const fakeHttp = (answer: Answer) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, answer(url, request)))
    )
  )

const decoder = new TextDecoder()

export const formBody = (request: HttpClientRequest.HttpClientRequest) =>
  new URLSearchParams(
    Predicate.isTagged(request.body, "Uint8Array")
      ? decoder.decode(request.body.body)
      : ""
  )

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json))

export const jsonBody = (request: HttpClientRequest.HttpClientRequest) =>
  Predicate.isTagged(request.body, "Uint8Array")
    ? decodeJson(decoder.decode(request.body.body))
    : {}

const encodeToolFailure = Schema.encodeSync(ToolFailure)

export const toolFailureBody = (error: string, message: string) =>
  encodeToolFailure(new ToolFailure({ error, message }))
