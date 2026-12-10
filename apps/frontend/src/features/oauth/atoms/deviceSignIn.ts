import type { DeviceSignIn } from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"

export const deviceSignInRequest = (userCode: string) =>
  ({ _view: "deviceSignIn", query: { user_code: userCode } }) as const

export type DeviceSignInRequest = ReturnType<typeof deviceSignInRequest>

const deviceSignInQuery = (req: DeviceSignInRequest) =>
  query("oauthApplications", "deviceSignIn", {
    query: req.query,
    reactivityKeys: [Keys.deviceSignIn(req.query.user_code)]
  })

export const deviceSignInAtom = Atom.family((req: DeviceSignInRequest) =>
  Atom.optimistic(deviceSignInQuery(req))
)

export type DeviceDecision = Readonly<{ userCode: string; approve: boolean }>

const decided = (signIn: DeviceSignIn, input: DeviceDecision) => ({
  ...signIn,
  status: input.approve ? ("approved" as const) : ("denied" as const)
})

export const decideDeviceSignInAtom = Atom.family((req: DeviceSignInRequest) =>
  viewMutation(deviceSignInAtom(req), {
    name: "decideDeviceSignIn",
    predict: decided,
    call: (client, input: DeviceDecision) =>
      client.oauthApplications.decideDeviceSignIn({ payload: input }),
    confirm: (signIn, _confirmed, input) => decided(signIn, input),
    publish: (_confirmed, input) =>
      input.approve ? [Keys.oauthApplications()] : []
  })
)
