import * as Config from "effect/Config"
import * as Context from "effect/Context"
import { Aead, SecureRandom } from "effect/crypto"
import * as Effect from "effect/Effect"
import * as Base64 from "effect/encoding/Base64"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

export class SecretCryptoUnavailable extends Schema.TaggedError<SecretCryptoUnavailable>()(
  "SecretCryptoUnavailable",
  { reason: Schema.String }
) {}

export type SealedSecret = Readonly<{
  ciphertext: string
  nonce: string
  tag: string
}>

export class SecretCrypto extends Context.Service<
  SecretCrypto,
  Readonly<{
    seal: (
      plaintext: string
    ) => Effect.Effect<SealedSecret, SecretCryptoUnavailable>
    open: (
      sealed: SealedSecret
    ) => Effect.Effect<string, SecretCryptoUnavailable>
  }>
>()("@pp/core/storage/SecretCrypto") {}

const KEY_PROBLEMS = {
  key_missing: "USER_SECRET_ENCRYPTION_KEY is missing",
  key_length: "USER_SECRET_ENCRYPTION_KEY must be a base64-encoded 32-byte key"
}

const loadKey = Config.Redacted("USER_SECRET_ENCRYPTION_KEY").pipe(
  Config.map(Redacted.value),
  Config.withDefault(""),
  Config.map((raw) => {
    if (raw === "") return Result.fail("key_missing" as const)
    const key = Buffer.from(raw, "base64")
    return key.byteLength === 32
      ? Result.succeed(key)
      : Result.fail("key_length" as const)
  })
)

const NONCE_BYTES = 12
const TAG_BYTES = 16

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const make = Effect.gen(function* () {
  const aead = yield* Aead.Aead
  const random = yield* SecureRandom.SecureRandom
  const loaded = yield* loadKey
  const encryptionKey = Result.isSuccess(loaded)
    ? Effect.succeed(
        yield* Aead.key(Aead.aes256Gcm, loaded.success).pipe(Effect.orDie)
      )
    : Effect.logWarning(
        `secret encryption is not configured: ${KEY_PROBLEMS[loaded.failure]}`
      ).pipe(
        Effect.andThen(new SecretCryptoUnavailable({ reason: loaded.failure }))
      )

  const seal = Effect.fn("SecretCrypto.seal")(function* (plaintext: string) {
    const key = yield* encryptionKey
    const nonce = yield* random.randomBytes(NONCE_BYTES)
    const sealed = yield* aead
      .encrypt(key, encoder.encode(plaintext), { nonce })
      .pipe(Effect.orDie)
    const tagStart = sealed.length - TAG_BYTES
    return {
      ciphertext: Base64.encode(sealed.subarray(0, tagStart)),
      nonce: Base64.encode(nonce),
      tag: Base64.encode(sealed.subarray(tagStart))
    } satisfies SealedSecret
  })

  const open = Effect.fn("SecretCrypto.open")(function* (sealed: SealedSecret) {
    const key = yield* encryptionKey
    const openFailed = new SecretCryptoUnavailable({ reason: "open_failed" })
    const ciphertext = Base64.decode(sealed.ciphertext)
    const nonce = Base64.decode(sealed.nonce)
    const tag = Base64.decode(sealed.tag)
    if (
      Result.isFailure(ciphertext) ||
      Result.isFailure(nonce) ||
      Result.isFailure(tag)
    ) {
      return yield* openFailed
    }
    const plaintext = yield* aead
      .decrypt(key, new Uint8Array([...ciphertext.success, ...tag.success]), {
        nonce: nonce.success
      })
      .pipe(Effect.mapError(() => openFailed))
    return decoder.decode(plaintext)
  })

  return SecretCrypto.of({ seal, open })
})

export const layer = Layer.effect(SecretCrypto, make)
