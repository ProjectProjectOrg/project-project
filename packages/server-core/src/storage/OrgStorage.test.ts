import { it } from "@effect/vitest"
import { OrgScope, type OrgRole } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as Layer from "effect/Layer"
import { describe, expect } from "vitest"

import { databaseLayer } from "../../test/database"
import { orgScope } from "../access/testing"
import * as OrgStorage from "./OrgStorage"
import * as S3Storage from "./S3Storage"
import * as SecretCrypto from "./SecretCrypto"

describe("maskAccessKeyId", () => {
  it("masks a short key entirely", () => {
    expect(OrgStorage.maskAccessKeyId("abc")).toBe("***")
  })
})

const checkedAt = DateTime.toDate(DateTime.makeUnsafe("2026-09-24T10:00:00Z"))

const row = {
  endpoint: "https://storage.example.test",
  bucket: "private-bucket",
  region: "auto",
  keyPrefix: "private-prefix",
  forcePathStyle: true,
  accessKeyId: "AKIA00001234",
  status: "active",
  connectedAt: checkedAt,
  lastCheckedAt: checkedAt,
  lastCheckError: "private upstream details"
}

const storageLayer = OrgStorage.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      databaseLayer(() =>
        Effect.succeed([
          [
            row.endpoint,
            row.bucket,
            row.region,
            row.keyPrefix,
            row.forcePathStyle,
            row.accessKeyId,
            row.status,
            row.connectedAt.toISOString(),
            row.lastCheckedAt.toISOString(),
            row.lastCheckError
          ]
        ])
      ),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die(new Error("Unexpected HTTP request")))
      ),
      Layer.mock(S3Storage.S3Storage, {}),
      Layer.mock(SecretCrypto.SecretCrypto, {})
    )
  )
)

const as = (role: OrgRole) => Effect.provideService(OrgScope, orgScope(role))

describe("OrgStorage", () => {
  it.effect("shows the connection details to people who manage storage", () =>
    Effect.gen(function* () {
      const storage = yield* OrgStorage.OrgStorage
      const status = yield* storage.getStatus().pipe(as("admin"))
      expect(status).toMatchObject({
        status: "active",
        bucket: "private-bucket",
        accessKeyIdMasked: "********1234",
        lastCheckError: "private upstream details"
      })
    }).pipe(Effect.provide(storageLayer))
  )

  it.effect(
    "tells everyone else only whether storage works, without its configuration",
    () =>
      Effect.gen(function* () {
        const storage = yield* OrgStorage.OrgStorage
        for (const role of ["member", "guest"] as const) {
          expect(yield* storage.getStatus().pipe(as(role))).toStrictEqual({
            status: "active",
            endpoint: null,
            bucket: null,
            region: null,
            keyPrefix: null,
            accessKeyIdMasked: null,
            forcePathStyle: true,
            connectedAt: checkedAt,
            lastCheckedAt: checkedAt,
            lastCheckError: null
          })
        }
      }).pipe(Effect.provide(storageLayer))
  )
})

describe("OrgStorage.requireConnection", () => {
  it.effect(
    "serves the connection from memory until storage is reconnected or disconnected",
    () => {
      let stored: string | null = "first-secret"
      let sealed = ""
      let opened = 0
      const layer = OrgStorage.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            databaseLayer(({ sql }) => {
              if (
                sql.includes('"encrypted_secret_key"') &&
                sql.startsWith("select")
              ) {
                return Effect.succeed(
                  stored === null
                    ? []
                    : [
                        [
                          row.endpoint,
                          row.bucket,
                          row.region,
                          row.keyPrefix,
                          row.forcePathStyle,
                          row.accessKeyId,
                          stored,
                          "nonce",
                          "tag"
                        ]
                      ]
                )
              }
              if (sql.startsWith('insert into "organization_integration"')) {
                return Effect.succeed([["integration-2"]])
              }
              if (sql.startsWith('insert into "organization_s3_integration"')) {
                stored = sealed
              }
              if (sql.startsWith('update "organization_integration"')) {
                stored = null
              }
              return Effect.succeed([])
            }),
            Layer.mock(S3Storage.S3Storage, {
              checkConnection: () => Effect.void,
              presignPut: () =>
                Effect.succeed("https://storage.example.test/check"),
              headObject: () =>
                Effect.succeed({
                  byteSize: 1,
                  contentType: null,
                  contentHash: null
                }),
              deleteObject: () => Effect.void
            }),
            Layer.mock(SecretCrypto.SecretCrypto, {
              seal: (plaintext) =>
                Effect.sync(() => {
                  sealed = plaintext
                  return { ciphertext: plaintext, nonce: "nonce", tag: "tag" }
                }),
              open: ({ ciphertext }) =>
                Effect.sync(() => {
                  opened += 1
                  return ciphertext
                })
            })
          )
        )
      )

      return Effect.gen(function* () {
        const storage = yield* OrgStorage.OrgStorage
        yield* storage.requireConnection("acme")
        const first = yield* storage.requireConnection("acme")
        expect(first.secretAccessKey).toBe("first-secret")
        expect(opened).toBe(1)

        yield* storage
          .connect({
            endpoint: row.endpoint,
            bucket: row.bucket,
            region: row.region,
            keyPrefix: row.keyPrefix,
            forcePathStyle: row.forcePathStyle,
            accessKeyId: row.accessKeyId,
            secretAccessKey: "rotated-secret"
          })
          .pipe(as("admin"))
        const rotated = yield* storage.requireConnection("acme")
        expect(rotated.secretAccessKey).toBe("rotated-secret")

        yield* storage.disconnect().pipe(as("admin"))
        const error = yield* Effect.flip(storage.requireConnection("acme"))
        expect(error._tag).toBe("StorageNotConnected")
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(
          FetchHttpClient.Fetch,
          Object.assign(
            () => Promise.resolve(new Response(null, { status: 200 })),
            { preconnect: () => undefined }
          )
        )
      )
    }
  )
})
