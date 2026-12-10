import * as Effect from "effect/Effect"
import * as Atom from "effect/reactivity/Atom"
import * as Reactivity from "effect/reactivity/Reactivity"

import { Api } from "@/api/Api"
import { Keys } from "@/api/keys"
import { query } from "@/api/query"

export const deviceSignInAtom = Atom.family((userCode: string) =>
  query("oauthApplications", "deviceSignIn", {
    query: { user_code: userCode },
    reactivityKeys: [Keys.deviceSignIn(userCode)]
  })
)

export const decideDeviceSignInAtom = Atom.family((userCode: string) =>
  Api.runtime.fn(
    Effect.fn("decideDeviceSignIn")(function* (approve: boolean) {
      yield* Api.use((client) =>
        client.oauthApplications.decideDeviceSignIn({
          payload: { userCode, approve }
        })
      )
      yield* Reactivity.invalidate([
        Keys.deviceSignIn(userCode),
        ...(approve ? [Keys.oauthApplications()] : [])
      ])
    })
  )
)
