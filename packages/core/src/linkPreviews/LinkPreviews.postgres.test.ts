// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { DbLive, migrationsFolder } from "@pp/db"
import { testHttpClient } from "@pp/shared/http/testing"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as Effect from "effect/Effect"
import type * as HttpClient from "effect/http/HttpClient"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect } from "vitest"

import * as LinkPreviews from "./LinkPreviews"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

type Route = (url: string) => Response

const fakeNetwork = (route: Route) => {
  const requested: Array<string> = []
  const http = testHttpClient(({ url }) => {
    requested.push(url)
    return route(url)
  })
  return { requested, http }
}

const html = (body: string) =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" }
  })

const icon = () =>
  new Response(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12" fill="#24292e"/></svg>',
    { headers: { "content-type": "image/svg+xml" } }
  )

describe.skipIf(!databaseUrl)("LinkPreviews", () => {
  const origin = "http://93.184.216.34"
  let pool: Pool
  let layer: Layer.Layer<
    LinkPreviews.LinkPreviews,
    never,
    HttpClient.HttpClient
  >

  const preview = (url: string, http: ReturnType<typeof fakeNetwork>["http"]) =>
    Effect.flatMap(LinkPreviews.LinkPreviews, (linkPreviews) =>
      linkPreviews.get(url)
    ).pipe(Effect.provide(layer.pipe(Layer.provide(http))))

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Test database URL is required")
    const url = new URL(databaseUrl)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    ) {
      throw new Error("Test requires an isolated local database")
    }
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), { migrationsFolder })
    layer = LinkPreviews.layer.pipe(
      Layer.provide(DbLive),
      Layer.provide(
        PgClient.layer({ url: Redacted.make(databaseUrl), maxConnections: 1 })
      ),
      Layer.orDie
    )
  })

  afterAll(async () => {
    await pool?.end()
  })

  it.effect(
    "never requests a private address that a public page redirects to",
    () =>
      Effect.gen(function* () {
        const page = `${origin}/${randomUUID()}`
        const network = fakeNetwork((url) =>
          url === page
            ? new Response(null, {
                status: 302,
                headers: { location: "http://169.254.169.254/latest/meta-data" }
              })
            : html("<title>Secret</title>")
        )

        const result = yield* preview(page, network.http)

        expect(network.requested).toEqual([page])
        expect(result).toEqual({
          url: page,
          title: null,
          faviconUrl: null,
          faviconRendering: "original"
        })
      })
  )

  it.effect("serves a cached preview without fetching the page again", () =>
    Effect.gen(function* () {
      const page = `${origin}/${randomUUID()}`
      const network = fakeNetwork((url) =>
        url === page
          ? html(
              `<head><title>Example</title><link rel="icon" href="/icon.svg"></head>`
            )
          : icon()
      )

      const first = yield* preview(page, network.http)
      const second = yield* preview(`${page}#section`, network.http)

      expect(first).toEqual({
        url: page,
        title: "Example",
        faviconUrl: `${origin}/icon.svg`,
        faviconRendering: "monochrome"
      })
      expect(second).toEqual(first)
      expect(network.requested).toEqual([page, `${origin}/icon.svg`])
    })
  )
  it.effect("never follows a favicon redirect to a private address", () =>
    Effect.gen(function* () {
      const page = `${origin}/${randomUUID()}`
      const favicon = `${origin}/${randomUUID()}.svg`
      const network = fakeNetwork((url) =>
        url === page
          ? html(`<title>Example</title><link rel="icon" href="${favicon}">`)
          : new Response(null, {
              status: 302,
              headers: { location: "http://169.254.169.254/icon.svg" }
            })
      )
      const result = yield* preview(page, network.http)
      expect(result).toEqual({
        url: page,
        title: "Example",
        faviconUrl: favicon,
        faviconRendering: "original"
      })
      expect(network.requested).toEqual([page, favicon])
    })
  )

  it.effect("stops reading oversized favicons and keeps the page preview", () =>
    Effect.gen(function* () {
      const page = `${origin}/${randomUUID()}`
      let cancelled = false
      const network = fakeNetwork((url) =>
        url === page
          ? html('<title>Example</title><link rel="icon" href="/large.svg">')
          : new Response(
              new ReadableStream({
                pull: (controller) =>
                  controller.enqueue(new Uint8Array(256 * 1024 + 1)),
                cancel: () => {
                  cancelled = true
                }
              })
            )
      )
      const result = yield* preview(page, network.http)
      expect(result).toEqual({
        url: page,
        title: "Example",
        faviconUrl: `${origin}/large.svg`,
        faviconRendering: "original"
      })
      expect(cancelled).toBe(true)
    })
  )

  it.effect(
    "classifies an existing cached icon once without refetching its page",
    () =>
      Effect.gen(function* () {
        const page = `${origin}/${randomUUID()}`
        const favicon = `${origin}/${randomUUID()}.svg`
        yield* Effect.promise(() =>
          pool.query(
            "INSERT INTO link_preview (url, title, favicon_url, fetched_at) VALUES ($1, $2, $3, now())",
            [page, "Cached", favicon]
          )
        )
        const network = fakeNetwork(() => icon())
        const first = yield* preview(page, network.http)
        const second = yield* preview(page, network.http)
        expect(first).toEqual({
          url: page,
          title: "Cached",
          faviconUrl: favicon,
          faviconRendering: "monochrome"
        })
        expect(second).toEqual(first)
        expect(network.requested).toEqual([favicon])
      })
  )

  it.effect(
    "keeps a concurrently refreshed preview when an older icon classification finishes",
    () =>
      Effect.gen(function* () {
        const page = `${origin}/${randomUUID()}`
        const favicon = `${origin}/${randomUUID()}.svg`
        yield* Effect.promise(() =>
          pool.query(
            "INSERT INTO link_preview (url, title, favicon_url, fetched_at) VALUES ($1, $2, $3, now())",
            [page, "Cached", favicon]
          )
        )
        const network = fakeNetwork(
          () =>
            new Response(
              new ReadableStream({
                async start(controller) {
                  await pool.query(
                    "UPDATE link_preview SET title = 'Refreshed', favicon_url = $2, favicon_rendering = 'original', fetched_at = now() + interval '1 minute' WHERE url = $1",
                    [page, `${origin}/new.svg`]
                  )
                  controller.enqueue(new Uint8Array(await icon().arrayBuffer()))
                  controller.close()
                }
              })
            )
        )
        yield* preview(page, network.http)
        const current = yield* preview(page, network.http)
        expect(current).toMatchObject({
          title: "Refreshed",
          faviconUrl: `${origin}/new.svg`,
          faviconRendering: "original"
        })
      })
  )
})
