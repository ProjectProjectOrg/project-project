// THE PUBLIC `User` SHAPE.
// ============================================================================
// This is what `/me` returns and what `CurrentUser` carries through the
// middleware. Frontend code reads this; backend handlers return values
// matching it.
//
// Note: this is a Schema, not just a TypeScript interface. The runtime
// `User` constant is what `addSuccess(User)` references on an endpoint;
// the type alias `User` (derived via `typeof User.Type`) is what TypeScript
// uses everywhere else.
//
// FIELD CHOICES
// ----------------------------------------------------------------------------
// Match Better Auth's user shape, but trim to what we actually use:
//
//   id          string                 — Better Auth's user id (uuid-ish)
//   email       string                 — primary email (Better Auth requires it)
//   name        string                 — display name from GitHub
//   image       string | null          — avatar url, may be missing
//   createdAt   Date (ISO string wire) — when the row was created
//
// We deliberately don't expose `emailVerified`, `updatedAt`, or
// provider-specific fields. Add them only if a UI needs them.
//
// DATE HANDLING
// ----------------------------------------------------------------------------
// `Schema.DateFromString` decodes from an ISO string into a `Date` object on the
// frontend, encodes a `Date` to an ISO string on the backend. This matches
// Better Auth's wire format (Drizzle returns `Date` objects, JSON.stringify
// turns those into ISO strings).
//
// In Phase 2 (markdown frontmatter) you'll meet a related quirk: gray-matter
// parses some YAML date forms into `Date`, others into strings. The fix is
// to be strict at the schema boundary — declare ISO strings, validate, done.

import * as Schema from "effect/Schema"

import { PersonalEverhour } from "../everhour/Everhour"

export const UserId = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(
    Schema.makeFilter((id) =>
      id === "mine" || id === "unassigned"
        ? "Reserved filter value cannot be used as a user id"
        : undefined
    )
  ),
  Schema.brand("UserId")
)
export type UserId = typeof UserId.Type

export const PersonalGithub = Schema.Struct({
  connected: Schema.Boolean
})
export type PersonalGithub = typeof PersonalGithub.Type

export const EditorPreference = Schema.Literals([
  "github",
  "github_dev",
  "vscode",
  "cursor",
  "jetbrains"
])
export type EditorPreference = typeof EditorPreference.Type

export const defaultEditorPreference: EditorPreference = "github"

export const AvatarSource = Schema.Literals(["generated", "github", "google"])
export type AvatarSource = typeof AvatarSource.Type

export const ChipColors = Schema.Literals(["flat", "rich"])
export type ChipColors = typeof ChipColors.Type

export const defaultChipColors: ChipColors = "flat"

export const AvatarOption = Schema.Struct({
  source: AvatarSource,
  image: Schema.NullOr(Schema.String)
})
export type AvatarOption = typeof AvatarOption.Type

export const UserSettings = Schema.Struct({
  avatarSource: Schema.NullOr(AvatarSource),
  editorPreference: EditorPreference,
  chipColors: ChipColors,
  timeZone: Schema.NullOr(Schema.String)
})
export type UserSettings = typeof UserSettings.Type

export const UpdateUserSettingsInput = Schema.Struct({
  avatarSource: Schema.optional(AvatarSource),
  editorPreference: Schema.optional(EditorPreference),
  chipColors: Schema.optional(ChipColors),
  timeZone: Schema.optional(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(64)))
  )
})
export type UpdateUserSettingsInput = typeof UpdateUserSettingsInput.Type

export const UserSummary = Schema.Struct({
  id: UserId,
  email: Schema.String,
  name: Schema.String,
  username: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String)
})
export type UserSummary = typeof UserSummary.Type

export const User = Schema.Struct({
  ...UserSummary.fields,
  createdAt: Schema.DateFromString,
  // The slug of the org this user is currently acting in (mirrors
  // session.activeOrganizationId, joined to organization.slug). Null when
  // the user has no active org (fresh signup, pre-onboarding). Frontend
  // reads this off `meAtom` so "current org" is available everywhere
  // without a second fetch.
  activeOrgSlug: Schema.NullOr(Schema.String),
  personalGithub: PersonalGithub,
  personalEverhour: PersonalEverhour,
  settings: UserSettings,
  avatarOptions: Schema.Array(AvatarOption)
})
export type User = typeof User.Type

export const Me = Schema.Struct({
  ...User.fields,
  instanceAdmin: Schema.Boolean
})
export type Me = typeof Me.Type

export type UserIdentity = Omit<
  User,
  | "activeOrgSlug"
  | "personalGithub"
  | "personalEverhour"
  | "settings"
  | "avatarOptions"
>
