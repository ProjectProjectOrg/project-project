import { T3CodeHost } from "@pp/integration-t3code/Host"
import { isPublicHost } from "@pp/server-core/linkPreviews/publicAddress"
import * as SecretCrypto from "@pp/server-core/storage/SecretCrypto"
import { T3CodeError } from "@pp/shared"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

const unavailable = () =>
  new T3CodeError({ reason: "t3code_secret_storage_unavailable" })

/**
 * `T3CODE_ALLOW_LOCAL_ADDRESSES` lets a development server connect to a T3
 * Code on loopback over plain http. Production leaves it off, so only public
 * https addresses are reached.
 */
export const T3CodeHostLive = Layer.effect(
  T3CodeHost,
  Effect.gen(function* () {
    const secrets = yield* SecretCrypto.SecretCrypto
    const publicBaseUrl = yield* Config.String("BETTER_AUTH_URL").pipe(
      Config.withDefault("http://localhost:5173")
    )
    const allowLocalAddresses = yield* Config.Boolean(
      "T3CODE_ALLOW_LOCAL_ADDRESSES"
    ).pipe(Config.withDefault(false))
    return T3CodeHost.of({
      seal: (plaintext) =>
        secrets.seal(plaintext).pipe(Effect.mapError(unavailable)),
      open: (sealed) => secrets.open(sealed).pipe(Effect.mapError(unavailable)),
      isPublicUrl: isPublicHost,
      allowLocalAddresses,
      publicBaseUrl
    })
  })
)
