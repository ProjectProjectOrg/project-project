import { UserId } from "@pp/shared"
import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import {
  instanceUser,
  instanceUserRequest,
  instanceUsers,
  instanceUsersRequest
} from "@/features/instance/atoms/instanceUsers"
import { InstancePage } from "@/features/instance/components/InstancePage"
import { m } from "@/paraglide/messages"

const Search = Schema.Struct({
  user: Schema.optional(UserId)
})

export const Route = createFileRoute("/_authed/instance")({
  component: InstancePage,
  validateSearch: Schema.toStandardSchemaV1(Search),
  loaderDeps: ({ search }) => ({ user: search.user }),
  loader: ({ context: { registry }, deps }) => {
    registry.mount(instanceUsers(instanceUsersRequest("", undefined)))()
    if (deps.user !== undefined)
      registry.mount(instanceUser(instanceUserRequest(deps.user)))()
    return {
      crumb: [
        Crumb.static({ label: m.instance_sidebar_heading(), to: "/instance" }),
        Crumb.static({ label: m.instance_accounts_title() })
      ]
    }
  }
})
