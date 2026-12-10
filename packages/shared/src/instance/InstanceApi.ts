import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import * as Schema from "effect/Schema"

import { InstanceAdminAccess } from "../access/InstanceAdminAccess"
import { Authentication } from "../auth/Authentication"
import { UserId } from "../auth/User"
import { Forbidden, NotFound } from "../errors"
import { Page } from "../pagination/Pagination"
import {
  EmailTaken,
  InstanceEmailChange,
  InstanceUser,
  InstanceUserDetail,
  InstanceUserDisabled,
  InstanceUsersQuery
} from "./InstanceUser"

const userParams = Schema.Struct({ userId: UserId })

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
      params: userParams,
      success: InstanceUserDetail,
      error: NotFound
    })
  )
  .add(
    HttpApiEndpoint.patch("changeEmail", "/instance/users/:userId/email", {
      params: userParams,
      payload: InstanceEmailChange,
      success: InstanceUserDetail,
      error: [NotFound, EmailTaken, Forbidden]
    })
  )
  .add(
    HttpApiEndpoint.delete(
      "removeSignIn",
      "/instance/users/:userId/sign-in-methods/:providerId",
      {
        params: Schema.Struct({ userId: UserId, providerId: Schema.String }),
        success: InstanceUserDetail,
        error: NotFound
      }
    )
  )
  .add(
    HttpApiEndpoint.post("signOutUser", "/instance/users/:userId/sign-out", {
      params: userParams,
      success: InstanceUserDetail,
      error: NotFound
    })
  )
  .add(
    HttpApiEndpoint.put("setUserDisabled", "/instance/users/:userId/disabled", {
      params: userParams,
      payload: InstanceUserDisabled,
      success: InstanceUserDetail,
      error: [NotFound, Forbidden]
    })
  )
  .middleware(InstanceAdminAccess)
  .middleware(Authentication)
