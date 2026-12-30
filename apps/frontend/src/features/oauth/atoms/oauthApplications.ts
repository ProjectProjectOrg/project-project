import * as Atom from "effect/reactivity/Atom"

import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"

export const oauthApplicationsRequest = () =>
  ({ _view: "oauthApplications" }) as const

export type OAuthApplicationsRequest = ReturnType<
  typeof oauthApplicationsRequest
>

const oauthApplicationsQuery = (_req: OAuthApplicationsRequest) =>
  query("oauthApplications", "list", {
    reactivityKeys: [Keys.oauthApplications()]
  })

export const oauthApplicationsAtom = Atom.family(
  (req: OAuthApplicationsRequest) =>
    Atom.optimistic(oauthApplicationsQuery(req))
)

const withoutApplication = <A extends Readonly<{ id: string }>>(
  applications: ReadonlyArray<A>,
  id: string
) => applications.filter((application) => application.id !== id)

export const revokeOAuthApplicationAtom = Atom.family(
  ({
    req,
    id
  }: Readonly<{
    req: OAuthApplicationsRequest
    id: string
  }>) =>
    viewMutation(oauthApplicationsAtom(req), {
      name: "deleteOauthApplication",
      predict: (applications, _input: void) =>
        withoutApplication(applications, id),
      call: (client) => client.oauthApplications.revoke({ params: { id } }),
      confirm: (applications) => withoutApplication(applications, id)
    })
)
