import type {
  ConnectT3CodeInput,
  T3CodeOrgProjects,
  UpdateT3CodeLaunchSettingsInput
} from "@pp/shared"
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

const launchSettingsQuery = query("t3code", "launchSettings", {
  reactivityKeys: [Keys.t3codeLaunchSettings()]
})

export const t3codeLaunchSettingsAtom = Atom.optimistic(launchSettingsQuery)

export const updateT3CodeLaunchSettingsAtom = viewMutation(
  t3codeLaunchSettingsAtom,
  {
    name: "updateT3CodeLaunchSettings",
    predict: (settings, input: UpdateT3CodeLaunchSettingsInput) => ({
      ...settings,
      ...input
    }),
    call: (client, input) =>
      client.t3code.updateLaunchSettings({ payload: input }),
    confirm: replaceWith
  }
)

/** The providers and models the member's T3 Code can run; read live from it. */
export const t3codeCapabilitiesAtom = query("t3code", "capabilities", {
  reactivityKeys: [Keys.t3codeProfile()]
})

export const t3codeOrgProjectsAtom = Atom.family((orgSlug: string) =>
  Atom.optimistic(
    query("t3code", "orgProjects", {
      params: { orgSlug },
      reactivityKeys: [Keys.t3codeOrgProjects(orgSlug), Keys.t3codeProfile()]
    })
  )
)

export type SetT3CodeProjectRequest = Readonly<{
  slug: string
  t3ProjectId: string | null
  t3ProjectTitle: string | null
}>

const withChoice = (view: T3CodeOrgProjects, input: SetT3CodeProjectRequest) =>
  ({
    ...view,
    projects: view.projects.map((project) =>
      project.slug === input.slug
        ? {
            ...project,
            t3ProjectId: input.t3ProjectId,
            t3ProjectTitle: input.t3ProjectTitle
          }
        : project
    )
  }) satisfies T3CodeOrgProjects

export const setT3CodeProjectAtom = Atom.family((orgSlug: string) =>
  viewMutation(t3codeOrgProjectsAtom(orgSlug), {
    name: "setT3CodeProject",
    predict: withChoice,
    call: (client, input: SetT3CodeProjectRequest) =>
      client.t3code.setProject({
        params: { orgSlug, slug: input.slug },
        payload: {
          t3ProjectId: input.t3ProjectId,
          t3ProjectTitle: input.t3ProjectTitle
        }
      }),
    confirm: (view, confirmed, input) =>
      withChoice(view, { slug: input.slug, ...confirmed })
  })
)
