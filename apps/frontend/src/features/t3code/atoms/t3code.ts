import type {
  ConnectT3CodeInput,
  SetT3CodeProjectInput,
  StartT3CodeTicketInput,
  T3CodeOrgProjects,
  TicketId,
  UpdateT3CodeLaunchSettingsInput
} from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Atom from "effect/reactivity/Atom"

import { Api } from "@/api/Api"
import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import {
  coalescingMutation,
  replaceWith,
  viewMutation
} from "@/api/viewMutation"

export const t3codeProfileRequest = () => ({ _view: "t3codeProfile" }) as const

export type T3CodeProfileRequest = ReturnType<typeof t3codeProfileRequest>

export const t3codeProfileAtom = Atom.family((_req: T3CodeProfileRequest) =>
  Atom.optimistic(
    query("t3code", "profile", {
      reactivityKeys: [Keys.t3codeProfile()]
    })
  )
)

/**
 * Asks the server for the member's T3 Code approval page. The caller sends
 * the browser there; T3 Code redirects back to the profile when done.
 */
export const connectT3CodeAtom = Api.runtime.fn(
  Effect.fn("connectT3Code")(function* (input: ConnectT3CodeInput) {
    return yield* Api.use((client) => client.t3code.connect({ payload: input }))
  })
)

export type StartT3CodeTicketRequest = Readonly<{
  orgSlug: string
  slug: string
  ticketId: TicketId
  // Made once per start and reused on a retry, so a retry never makes a
  // second thread.
  clientRequestId: string
  // This start only, in place of the member's settings.
  overrides: Pick<
    StartT3CodeTicketInput,
    "promptTemplate" | "t3Project" | "modelSelection" | "workspace"
  >
}>

/**
 * Starts a ticket in the member's T3 Code. The ticket's activity shows the
 * start through the project's change events, so nothing is refreshed here.
 */
export const startT3CodeTicketAtom = Api.runtime.fn(
  Effect.fn("startT3CodeTicket")(function* (input: StartT3CodeTicketRequest) {
    return yield* Api.use((client) =>
      client.t3code.startTicket({
        params: {
          orgSlug: input.orgSlug,
          slug: input.slug,
          id: input.ticketId
        },
        payload: {
          ...input.overrides,
          clientRequestId: input.clientRequestId
        }
      })
    )
  })
)

export const checkT3CodeAtom = Atom.family((req: T3CodeProfileRequest) =>
  viewMutation(t3codeProfileAtom(req), {
    name: "checkT3Code",
    predict: (profile, _input: void) => profile,
    call: (client) => client.t3code.checkProfile(),
    confirm: replaceWith
  })
)

export const disconnectT3CodeAtom = Atom.family((req: T3CodeProfileRequest) =>
  viewMutation(t3codeProfileAtom(req), {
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
)

export const t3codeLaunchSettingsRequest = () =>
  ({ _view: "t3codeLaunchSettings" }) as const

export type T3CodeLaunchSettingsRequest = ReturnType<
  typeof t3codeLaunchSettingsRequest
>

export const t3codeLaunchSettingsAtom = Atom.family(
  (_req: T3CodeLaunchSettingsRequest) =>
    Atom.optimistic(
      query("t3code", "launchSettings", {
        reactivityKeys: [Keys.t3codeLaunchSettings()]
      })
    )
)

export const updateT3CodeLaunchSettingsAtom = Atom.family(
  (req: T3CodeLaunchSettingsRequest) =>
    coalescingMutation(t3codeLaunchSettingsAtom(req), {
      name: "updateT3CodeLaunchSettings",
      idleTTL: "5 minutes",
      predict: (settings, input: UpdateT3CodeLaunchSettingsInput) => ({
        ...settings,
        ...input
      }),
      call: (client, input) =>
        client.t3code.updateLaunchSettings({ payload: input }),
      confirm: replaceWith
    })
)

export const t3codeCapabilitiesRequest = () =>
  ({ _view: "t3codeCapabilities" }) as const

export type T3CodeCapabilitiesRequest = ReturnType<
  typeof t3codeCapabilitiesRequest
>

/** The providers and models the member's T3 Code can run; read live from it. */
export const t3codeCapabilitiesAtom = Atom.family(
  (_req: T3CodeCapabilitiesRequest) =>
    Atom.optimistic(
      query("t3code", "capabilities", {
        reactivityKeys: [Keys.t3codeProfile()]
      })
    )
)

export const t3codeOrgProjectsRequest = (orgSlug: string) =>
  ({ _view: "t3codeOrgProjects", params: { orgSlug } }) as const

export type T3CodeOrgProjectsRequest = ReturnType<
  typeof t3codeOrgProjectsRequest
>

export const t3codeOrgProjectsAtom = Atom.family(
  (req: T3CodeOrgProjectsRequest) =>
    Atom.optimistic(
      query("t3code", "orgProjects", {
        params: req.params,
        reactivityKeys: [
          Keys.t3codeOrgProjects(req.params.orgSlug),
          Keys.t3codeProfile()
        ]
      })
    )
)

const withChoice = (
  view: T3CodeOrgProjects,
  slug: string,
  choice: SetT3CodeProjectInput
) =>
  ({
    ...view,
    projects: view.projects.map((project) =>
      project.slug === slug
        ? {
            ...project,
            t3ProjectId: choice.t3ProjectId,
            t3ProjectTitle: choice.t3ProjectTitle
          }
        : project
    )
  }) satisfies T3CodeOrgProjects

export const setT3CodeProjectAtom = Atom.family(
  ({ req, slug }: Readonly<{ req: T3CodeOrgProjectsRequest; slug: string }>) =>
    viewMutation(t3codeOrgProjectsAtom(req), {
      name: "setT3CodeProject",
      predict: (view, input: SetT3CodeProjectInput) =>
        withChoice(view, slug, input),
      call: (client, input) =>
        client.t3code.setProject({
          params: { ...req.params, slug },
          payload: input
        }),
      confirm: (view, confirmed) => withChoice(view, slug, confirmed)
    })
)
