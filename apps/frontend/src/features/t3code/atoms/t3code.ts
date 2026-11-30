import type { ConnectT3CodeInput } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Atom from "effect/reactivity/Atom"

import { Api } from "@/api/Api"
import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import { replaceWith, viewMutation } from "@/api/viewMutation"

const t3codeProfileQuery = query("t3code", "profile", {
  reactivityKeys: [Keys.t3codeProfile()]
})

export const t3codeProfileAtom = Atom.optimistic(t3codeProfileQuery)

/**
 * Asks the server for the member's T3 Code approval page. The caller sends
 * the browser there; T3 Code redirects back to the profile when done.
 */
export const connectT3CodeAtom = Api.runtime.fn(
  Effect.fn("connectT3Code")(function* (input: ConnectT3CodeInput) {
    return yield* Api.use((client) => client.t3code.connect({ payload: input }))
  })
)

export const checkT3CodeAtom = viewMutation(t3codeProfileAtom, {
  name: "checkT3Code",
  predict: (profile, _input: void) => profile,
  call: (client) => client.t3code.checkProfile(),
  confirm: replaceWith
})

export const disconnectT3CodeAtom = viewMutation(t3codeProfileAtom, {
  name: "disconnectT3Code",
  predict: (_profile, _input: void) => ({
    connected: false,
    status: null,
    reconnectReason: null,
    mcpUrl: null,
    environmentId: null,
    environmentLabel: null,
    canStartThreads: false,
    connectedAt: null,
    expiresAt: null,
    lastVerifiedAt: null,
    lastCheckError: null
  }),
  call: (client) => client.t3code.disconnectProfile(),
  confirm: replaceWith
})
