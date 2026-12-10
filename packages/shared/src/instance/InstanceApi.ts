import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import * as Schema from "effect/Schema"

import { InstanceAdminAccess } from "../access/InstanceAdminAccess"
import { Authentication } from "../auth/Authentication"
import { UserId } from "../auth/User"
import { NotFound } from "../errors"
import { Page } from "../pagination/Pagination"
import {
  InstanceUser,
  InstanceUserDetail,
  InstanceUsersQuery
} from "./InstanceUser"

export const InstanceGroup = HttpApiGroup.make("instance")
  .add(
    HttpApiEndpoint.get("users", "/instance/users", {
      query: InstanceUsersQuery,
      success: Page(InstanceUser),
      error: NotFound
    })
  )
  .add(
    HttpApiEndpoint.get("user", "/instance/users/:userId", {
      params: Schema.Struct({ userId: UserId }),
      success: InstanceUserDetail,
      error: NotFound
    })
  )
  .middleware(InstanceAdminAccess)
  .middleware(Authentication)
