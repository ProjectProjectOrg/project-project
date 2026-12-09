import * as Schema from "effect/Schema"

import { UserId } from "../auth/User"
import { InviteEmail, OrgRole } from "../organizations/Org"
import { Slug } from "../projects/Project"

export const InstanceUserOrg = Schema.Struct({
  slug: Slug,
  name: Schema.String,
  role: OrgRole
})
export type InstanceUserOrg = typeof InstanceUserOrg.Type

export const InstanceUser = Schema.Struct({
  id: UserId,
  name: Schema.String,
  email: Schema.String,
  image: Schema.NullOr(Schema.String),
  createdAt: Schema.DateFromString,
  lastActiveAt: Schema.NullOr(Schema.DateFromString),
  orgs: Schema.Array(InstanceUserOrg),
  signInMethods: Schema.Array(Schema.String)
})
export type InstanceUser = typeof InstanceUser.Type

export const InstanceUserDetail = Schema.Struct({
  ...InstanceUser.fields,
  activeSessions: Schema.Int
})
export type InstanceUserDetail = typeof InstanceUserDetail.Type

export const InstanceUsersQuery = Schema.Struct({
  q: Schema.optional(Schema.String),
  cursor: Schema.optional(Schema.String)
})
export type InstanceUsersQuery = typeof InstanceUsersQuery.Type

export const INSTANCE_USERS_LIMIT = 50

export const InstanceEmailChange = Schema.Struct({ email: InviteEmail })
export type InstanceEmailChange = typeof InstanceEmailChange.Type

// 409: another account already signs in with that address.
export class EmailTaken extends Schema.TaggedError<EmailTaken>()(
  "EmailTaken",
  { name: Schema.String },
  { httpApiStatus: 409 }
) {}
