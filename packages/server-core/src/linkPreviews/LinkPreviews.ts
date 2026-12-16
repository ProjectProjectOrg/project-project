import { Db } from "@pp/db"
import { linkPreview } from "@pp/db/schema"
import type { LinkPreview } from "@pp/shared"
import { and, eq, isNull } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import type * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Layer from "effect/Layer"
import * as Stream from "effect/Stream"

import { faviconRendering } from "./faviconRendering"
import {
  defaultFaviconUrl,
  parsePageMetadata,
  type PageMetadata
} from "./pageMetadata"
import { isPublicHost } from "./publicAddress"

export class LinkPreviews extends Context.Service<
  LinkPreviews,
  Readonly<{
    get: (url: string) => Effect.Effect<LinkPreview>
  }>
>()("@pp/server-core/linkPreviews/LinkPreviews") {}

const DAY_MS = 24 * 60 * 60 * 1000
const FRESH_MS = 7 * DAY_MS
const RETRY_MS = DAY_MS
const FETCH_TIMEOUT = "5 seconds"
const MAX_REDIRECTS = 5
const MAX_ICON_BYTES = 256 * 1024
const MAX_HTML_BYTES = 1024 * 1024
const USER_AGENT = "Mozilla/5.0 (compatible; ProjectProject link preview)"

const UNAVAILABLE: PageMetadata = { title: null, faviconUrl: null }

export const previewTarget = (raw: string, base?: URL) => {
  let url: URL
  try {
    url = new URL(raw.trim(), base)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null
  if (url.username !== "" || url.password !== "") return null
  if (url.port !== "") return null
  url.hash = ""
  return url
}

const decoderFor = (contentType: string) => {
  const label = /charset=["']?([^;"'\s]+)/i.exec(contentType)?.[1] ?? "utf-8"
  try {
    const decoder: unknown = Reflect.construct(TextDecoder, [label])
    return decoder instanceof TextDecoder ? decoder : new TextDecoder()
  } catch {
    return new TextDecoder()
  }
}

const HEAD_END = /<\/head\s*>|<body\b/i
const HEAD_END_OVERLAP = 16

const readHtmlHead = Effect.fnUntraced(function* (
  response: HttpClientResponse.HttpClientResponse
) {
  const decoder = decoderFor(response.headers["content-type"] ?? "")
  let html = ""
  let size = 0
  yield* response.stream.pipe(
    Stream.runForEachWhile((bytes) =>
      Effect.sync(() => {
        const chunk = bytes.subarray(0, MAX_HTML_BYTES - size)
        size += chunk.byteLength
        const scanFrom = Math.max(0, html.length - HEAD_END_OVERLAP)
        html += decoder.decode(chunk, { stream: true })
        return size < MAX_HTML_BYTES && !HEAD_END.test(html.slice(scanFrom))
      })
    )
  )
  return html
})

const discardBody = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.scoped(Stream.toPull(response.stream)).pipe(Effect.asVoid)

const isOk = (response: HttpClientResponse.HttpClientResponse) =>
  response.status >= 200 && response.status < 300

const isHtml = (response: HttpClientResponse.HttpClientResponse) =>
  /\b(text\/html|application\/xhtml\+xml)\b/i.test(
    response.headers["content-type"] ?? ""
  )

const fetchPublicResponse = Effect.fnUntraced(function* (
  http: HttpClient.HttpClient,
  start: URL,
  accept: string
) {
  let url = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!(yield* isPublicHost(url))) return null
    const response = yield* http
      .execute(
        HttpClientRequest.get(url.href, {
          headers: { "user-agent": USER_AGENT, accept }
        })
      )
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "manual"
        }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false)
      )
    const location = response.headers["location"]
    if (
      response.status >= 300 &&
      response.status < 400 &&
      location !== undefined
    ) {
      yield* discardBody(response)
      const next = previewTarget(location, url)
      if (next === null) return null
      url = next
      continue
    }
    return { response, url }
  }
  return null
})

const fetchPageMetadata = Effect.fnUntraced(function* (
  http: HttpClient.HttpClient,
  start: URL
) {
  const result = yield* fetchPublicResponse(
    http,
    start,
    "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
  )
  if (result === null) return UNAVAILABLE
  const { response, url } = result
  if (!isOk(response) || !isHtml(response)) {
    yield* discardBody(response)
    return { title: null, faviconUrl: defaultFaviconUrl(url) }
  }
  const html = yield* readHtmlHead(response)
  return parsePageMetadata(html, url)
})

const readIcon = Effect.fnUntraced(function* (
  response: HttpClientResponse.HttpClientResponse
) {
  const chunks: Array<Uint8Array> = []
  let size = 0
  yield* response.stream.pipe(
    Stream.runForEachWhile((chunk) =>
      Effect.sync(() => {
        size += chunk.byteLength
        if (size > MAX_ICON_BYTES) return false
        chunks.push(chunk)
        return true
      })
    )
  )
  if (size > MAX_ICON_BYTES) return null
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
})

const resolveFaviconRendering = Effect.fnUntraced(
  function* (http: HttpClient.HttpClient, src: string | null) {
    const target = src === null ? null : previewTarget(src)
    if (target === null) return "original"
    const result = yield* fetchPublicResponse(http, target, "image/*")
    if (result === null) return "original"
    if (!isOk(result.response)) {
      yield* discardBody(result.response)
      return "original"
    }
    const bytes = yield* readIcon(result.response)
    return bytes === null
      ? "original"
      : yield* Effect.promise(() => faviconRendering(bytes))
  },
  Effect.timeout(FETCH_TIMEOUT),
  Effect.orElseSucceed(() => "original" as const)
)

const resolvePageMetadata = (http: HttpClient.HttpClient, target: URL) =>
  fetchPageMetadata(http, target).pipe(
    Effect.timeout(FETCH_TIMEOUT),
    Effect.orElseSucceed(() => ({
      title: null,
      faviconUrl: defaultFaviconUrl(target)
    }))
  )

const make = Effect.gen(function* () {
  const db = yield* Db
  const http = yield* HttpClient.HttpClient

  const cached = (url: string) =>
    db
      .select()
      .from(linkPreview)
      .where(eq(linkPreview.url, url))
      .limit(1)
      .pipe(
        Effect.map((rows) => rows[0] ?? null),
        Effect.orElseSucceed(() => null)
      )

  const store = (row: typeof linkPreview.$inferInsert) =>
    db
      .insert(linkPreview)
      .values(row)
      .onConflictDoUpdate({
        target: linkPreview.url,
        set: {
          title: row.title,
          faviconUrl: row.faviconUrl,
          faviconRendering: row.faviconRendering,
          fetchedAt: row.fetchedAt
        }
      })
      .pipe(Effect.ignore)

  const get = Effect.fn("LinkPreviews.get")(function* (raw: string) {
    const target = previewTarget(raw)
    if (target === null)
      return {
        url: raw,
        ...UNAVAILABLE,
        faviconRendering: "original"
      } satisfies LinkPreview
    const url = target.href
    const now = yield* DateTime.nowAsDate
    const row = yield* cached(url)
    if (row !== null) {
      const maxAge = row.title === null ? RETRY_MS : FRESH_MS
      if (now.getTime() - row.fetchedAt.getTime() < maxAge) {
        const rendering =
          row.faviconRendering ??
          (yield* resolveFaviconRendering(http, row.faviconUrl))
        if (row.faviconRendering === null)
          yield* db
            .update(linkPreview)
            .set({ faviconRendering: rendering })
            .where(
              and(
                eq(linkPreview.url, url),
                isNull(linkPreview.faviconRendering),
                row.faviconUrl === null
                  ? isNull(linkPreview.faviconUrl)
                  : eq(linkPreview.faviconUrl, row.faviconUrl)
              )
            )
            .pipe(Effect.ignore)
        return {
          url,
          title: row.title,
          faviconUrl: row.faviconUrl,
          faviconRendering: rendering
        } satisfies LinkPreview
      }
    }
    const metadata = yield* resolvePageMetadata(http, target)
    const rendering = yield* resolveFaviconRendering(http, metadata.faviconUrl)
    yield* store({
      url,
      ...metadata,
      faviconRendering: rendering,
      fetchedAt: now
    })
    return {
      url,
      ...metadata,
      faviconRendering: rendering
    } satisfies LinkPreview
  })

  return LinkPreviews.of({ get })
})

export const layer = Layer.effect(LinkPreviews, make)
