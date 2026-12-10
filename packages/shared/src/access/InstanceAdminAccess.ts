import { HttpApiMiddleware } from "effect/http-api"

import type { CurrentUser } from "../auth/Authentication"
import { NotFound } from "../errors"

export class InstanceAdminAccess extends HttpApiMiddleware.Service<
  InstanceAdminAccess,
  {
    requires: CurrentUser
  }
>()("@pp/shared/access/InstanceAdminAccess", {
  error: NotFound
}) {}
