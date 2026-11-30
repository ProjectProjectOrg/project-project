import { T3CodeHost } from "@pp/integration-t3code/Host"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export const testHost = (
  overrides: Partial<{ allowLocalAddresses: boolean }> = {}
) =>
  Layer.succeed(T3CodeHost, {
    seal: (plaintext) =>
      Effect.succeed({ ciphertext: plaintext, nonce: "n", tag: "t" }),
    open: (sealed) => Effect.succeed(sealed.ciphertext),
    isPublicUrl: (url) => Effect.succeed(url.hostname.endsWith(".example")),
    allowLocalAddresses: overrides.allowLocalAddresses ?? false,
    publicBaseUrl: "https://pp.example"
  })
