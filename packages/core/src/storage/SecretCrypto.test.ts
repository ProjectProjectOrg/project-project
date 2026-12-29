import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { it } from "@effect/vitest"
import * as ConfigProvider from "effect/ConfigProvider"
import { SecureRandom } from "effect/crypto"
import * as Effect from "effect/Effect"
import * as Base64 from "effect/encoding/Base64"
import * as Layer from "effect/Layer"
import { describe, expect } from "vitest"

import * as SecretCrypto from "./SecretCrypto"

const withEncryptionKey = <A, E, R>(
  value: string | undefined,
  effect: Effect.Effect<A, E, R>
) =>
  effect.pipe(
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown(
        value === undefined ? {} : { USER_SECRET_ENCRYPTION_KEY: value }
      )
    )
  )

const withRandomKey = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  withEncryptionKey(Base64.encode(SecureRandom.randomBytesUnsafe(32)), effect)

const layer = SecretCrypto.layer.pipe(Layer.provide(BunCrypto.layer))

describe("SecretCrypto", () => {
  it.effect("opens a secret sealed by the node:crypto implementation", () =>
    withEncryptionKey(
      "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
      Effect.gen(function* () {
        const crypto = yield* SecretCrypto.SecretCrypto
        expect(
          yield* crypto.open({
            ciphertext: "ERQspg6TgF1CVtEMK9yZVvMmFAd5jlufMWN5",
            nonce: "pljri8eCE3IoRYfK",
            tag: "FJwiZSrKISD5htcyP+OGVA=="
          })
        ).toBe("sealed-before-effect-crypto")
      }).pipe(Effect.provide(layer))
    )
  )

  it.effect("round-trips a secret", () =>
    withRandomKey(
      Effect.gen(function* () {
        const crypto = yield* SecretCrypto.SecretCrypto
        const sealed = yield* crypto.seal("r2-secret-key")
        expect(yield* crypto.open(sealed)).toBe("r2-secret-key")
      }).pipe(Effect.provide(layer))
    )
  )

  it.effect("produces a different nonce every time", () =>
    withRandomKey(
      Effect.gen(function* () {
        const crypto = yield* SecretCrypto.SecretCrypto
        const a = yield* crypto.seal("same")
        const b = yield* crypto.seal("same")
        expect(a.nonce).not.toBe(b.nonce)
        expect(a.ciphertext).not.toBe(b.ciphertext)
      }).pipe(Effect.provide(layer))
    )
  )

  it.effect("fails to open a tampered ciphertext", () =>
    withRandomKey(
      Effect.gen(function* () {
        const crypto = yield* SecretCrypto.SecretCrypto
        const sealed = yield* crypto.seal("r2-secret-key")
        const result = yield* Effect.result(
          crypto.open({
            ...sealed,
            ciphertext: Buffer.from("tampered").toString("base64")
          })
        )
        expect(result._tag).toBe("Failure")
      }).pipe(Effect.provide(layer))
    )
  )

  it.effect("fails when the key is absent", () =>
    withEncryptionKey(
      undefined,
      Effect.gen(function* () {
        const crypto = yield* SecretCrypto.SecretCrypto
        const result = yield* Effect.result(crypto.seal("x"))
        expect(result._tag).toBe("Failure")
      }).pipe(Effect.provide(layer))
    )
  )

  it.effect("fails when the key is the wrong length", () =>
    withEncryptionKey(
      Buffer.from("short").toString("base64"),
      Effect.gen(function* () {
        const crypto = yield* SecretCrypto.SecretCrypto
        const result = yield* Effect.result(crypto.seal("x"))
        expect(result._tag).toBe("Failure")
      }).pipe(Effect.provide(layer))
    )
  )
})
