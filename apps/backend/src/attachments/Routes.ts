import * as Attachments from "@pp/server-core/attachments/Attachments"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import {
  attachmentViewParams,
  CurrentUser,
  normalizeContentType,
  parseAttachmentUrl,
  resolveAttachmentWidthRung,
  UserId
} from "@pp/shared"
import * as Effect from "effect/Effect"
import {
  HttpClient,
  type HttpClientResponse,
  HttpServerRequest,
  HttpServerResponse
} from "effect/http"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import * as Stream from "effect/Stream"
import sharp from "sharp"

import { toWebHeaders } from "../http/toWebHeaders"

const notFound = HttpServerResponse.text("Not Found", { status: 404 })

const decodeUserId = Schema.decodeSync(UserId)

const IMMUTABLE_CACHE_CONTROL = "private, max-age=31536000, immutable"

const immutableHeaders = (etag: string | null) =>
  etag === null
    ? { "cache-control": IMMUTABLE_CACHE_CONTROL }
    : { "cache-control": IMMUTABLE_CACHE_CONTROL, etag }

const contentHeaders = (etag: string | null) => ({
  ...immutableHeaders(etag),
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox"
})

const AttachmentDownloadQuery = Schema.fromURLSearchParams(
  Schema.Struct({ download: Schema.optionalKey(Schema.Literal("1")) })
)
const decodeAttachmentDownloadQuery = Schema.decodeOption(
  AttachmentDownloadQuery
)

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => null }).pipe(
    Effect.orElseSucceed(() => null)
  )

const UPSTREAM_TIMEOUT = "30 seconds"
const RESIZE_MAX_PIXELS = 40_000_000
const RESIZE_TIMEOUT_SECONDS = 10
const RESIZE_PERMITS = 4
const VARIANT_CACHE_MAX_BYTES = 64 * 1024 * 1024
const VARIANT_MAX_BYTES = 8 * 1024 * 1024

const resizeSlots = Semaphore.makeUnsafe(RESIZE_PERMITS)

type Variant = Readonly<{ bytes: Uint8Array; etag: string | null }>

const variants = new Map<string, Variant>()
let variantBytes = 0

const readVariant = (key: string) => {
  const variant = variants.get(key)
  if (variant === undefined) return undefined
  variants.delete(key)
  variants.set(key, variant)
  return variant
}

const storeVariant = (key: string, variant: Variant) => {
  if (variant.bytes.byteLength > VARIANT_MAX_BYTES) return
  const previous = variants.get(key)
  if (previous !== undefined) variantBytes -= previous.bytes.byteLength
  variants.delete(key)
  variants.set(key, variant)
  variantBytes += variant.bytes.byteLength
  for (const [oldestKey, oldest] of variants) {
    if (variantBytes <= VARIANT_CACHE_MAX_BYTES) break
    variants.delete(oldestKey)
    variantBytes -= oldest.bytes.byteLength
  }
}

const matchesEtag = (ifNoneMatch: string | undefined, etag: string | null) =>
  etag !== null &&
  ifNoneMatch !== undefined &&
  ifNoneMatch.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)

const notModified = (etag: string | null) =>
  HttpServerResponse.empty({ status: 304, headers: immutableHeaders(etag) })

const serveBytes = (
  variant: Variant,
  contentType: string,
  ifNoneMatch: string | undefined
) =>
  matchesEtag(ifNoneMatch, variant.etag)
    ? notModified(variant.etag)
    : HttpServerResponse.uint8Array(variant.bytes, {
        contentType,
        headers: contentHeaders(variant.etag)
      })

const openImage = (bytes: Uint8Array, animated: boolean) =>
  sharp(bytes, {
    limitInputPixels: RESIZE_MAX_PIXELS,
    animated
  }).timeout({ seconds: RESIZE_TIMEOUT_SECONDS })

const readMetadata = (bytes: Uint8Array) =>
  attempt(() => openImage(bytes, false).metadata())

const resizeTo = (bytes: Uint8Array, width: number, animated: boolean) =>
  attempt(() =>
    openImage(bytes, animated)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .keepIccProfile()
      .toBuffer()
  )

const streamOriginal = (
  response: HttpClientResponse.HttpClientResponse,
  contentType: string,
  upstreamEtag: string | null
) => {
  const etag = Attachments.deriveAttachmentEtag(upstreamEtag, null)
  return HttpServerResponse.stream(response.stream, {
    contentType,
    headers: contentHeaders(etag)
  })
}

type ProxyInput = Readonly<{
  signed: string
  contentType: string
  width: number | null
  variantKey: string
  ifNoneMatch: string | undefined
}>

const proxyAttachment = Effect.fn("attachmentRoutes.proxyAttachment")(
  function* (input: ProxyInput) {
    const { signed, contentType, ifNoneMatch } = input
    const rung = resolveAttachmentWidthRung(input.width)
    const variantKey = `${input.variantKey}/${rung}/${contentType}`

    const cached = rung === null ? undefined : readVariant(variantKey)
    if (cached !== undefined)
      return serveBytes(cached, contentType, ifNoneMatch)

    const http = yield* HttpClient.HttpClient
    const response = yield* http.get(signed).pipe(
      Effect.timeout(UPSTREAM_TIMEOUT),
      Effect.orElseSucceed(() => null)
    )
    if (response === null || response.status < 200 || response.status >= 300) {
      return notFound
    }

    const upstreamEtag = response.headers["etag"] ?? null
    const servedEtag = [
      Attachments.deriveAttachmentEtag(upstreamEtag, rung),
      Attachments.deriveAttachmentEtag(upstreamEtag, null)
    ].find((etag) => matchesEtag(ifNoneMatch, etag))
    if (servedEtag !== undefined) {
      yield* Effect.scoped(Stream.toPull(response.stream)).pipe(Effect.asVoid)
      return notModified(servedEtag)
    }

    if (rung === null) {
      return streamOriginal(response, contentType, upstreamEtag)
    }

    const buffer = yield* response.arrayBuffer.pipe(
      Effect.orElseSucceed(() => null)
    )
    if (buffer === null) return notFound

    const original = new Uint8Array(buffer)

    const variant = yield* resizeSlots.withPermit(
      Effect.gen(function* () {
        const metadata = yield* readMetadata(original)
        if (metadata === null) return null
        if (metadata.width === undefined || metadata.width <= rung) {
          return {
            bytes: original,
            etag: Attachments.deriveAttachmentEtag(upstreamEtag, null)
          } satisfies Variant
        }
        const animated = (metadata.pages ?? 1) > 1
        const resized = yield* resizeTo(original, rung, animated)
        if (resized === null) return null
        return {
          bytes: new Uint8Array(resized),
          etag: Attachments.deriveAttachmentEtag(upstreamEtag, rung)
        } satisfies Variant
      })
    )
    if (variant === null) return notFound

    storeVariant(variantKey, variant)
    return serveBytes(variant, contentType, undefined)
  }
)

const serveAttachment = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  const url = new URL(webReq.url)
  const ref = parseAttachmentUrl(url.pathname)
  if (!ref) return notFound

  const ba = yield* BetterAuth.BetterAuth
  const session = yield* ba
    .getSession(toWebHeaders(req.headers))
    .pipe(Effect.orElseSucceed(() => null))
  if (session === null) {
    return HttpServerResponse.text("Unauthorized", { status: 401 })
  }
  const { id, email, name, username, image, createdAt } = session.user
  const viewer = {
    id: decodeUserId(id),
    email,
    name,
    username: username ?? null,
    image: image ?? null,
    createdAt
  } satisfies CurrentUser["Service"]

  const downloadQuery = decodeAttachmentDownloadQuery(url.searchParams)
  const download = Option.isSome(downloadQuery)
    ? downloadQuery.value.download === "1"
    : false
  const view = attachmentViewParams(webReq.url)

  const attachments = yield* Attachments.Attachments
  const { url: signed, contentType } = yield* attachments
    .resolveForServing(ref.orgSlug, ref.id, { download })
    .pipe(Effect.provideService(CurrentUser, viewer))

  if (!Attachments.attachmentServesInline({ contentType, download })) {
    return HttpServerResponse.redirect(signed, {
      status: 302,
      headers: { "cache-control": "private, no-store" }
    })
  }

  return yield* proxyAttachment({
    signed,
    contentType: normalizeContentType(contentType),
    width: view.width,
    variantKey: `${ref.orgSlug}/${ref.id}`,
    ifNoneMatch: req.headers["if-none-match"]
  })
}).pipe(
  Effect.catchTags({
    NotFound: () => Effect.succeed(notFound),
    Forbidden: () => Effect.succeed(notFound),
    StorageNotConnected: () => Effect.succeed(notFound),
    StorageConfigMissing: () =>
      Effect.succeed(
        HttpServerResponse.text("Storage unavailable", { status: 503 })
      ),
    StorageError: () =>
      Effect.succeed(
        HttpServerResponse.text("Storage unavailable", { status: 424 })
      )
  }),
  Effect.catchCause((cause) =>
    Effect.andThen(
      Effect.logError("attachment route failure", cause),
      Effect.succeed(
        HttpServerResponse.text("Attachment failed", { status: 500 })
      )
    )
  )
)

export const attachmentRoutes = serveAttachment
