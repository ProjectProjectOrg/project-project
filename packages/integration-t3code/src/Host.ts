import type { T3CodeError } from "@pp/shared"
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"

type SealedSecret = Readonly<{ ciphertext: string; nonce: string; tag: string }>

export class T3CodeHost extends Context.Service<
  T3CodeHost,
  Readonly<{
    seal: (plaintext: string) => Effect.Effect<SealedSecret, T3CodeError>
    open: (sealed: SealedSecret) => Effect.Effect<string, T3CodeError>
    isPublicUrl: (url: URL) => Effect.Effect<boolean>
    allowLocalAddresses: boolean
    publicBaseUrl: string
  }>
>()("@pp/integration-t3code/Host/T3CodeHost") {}
