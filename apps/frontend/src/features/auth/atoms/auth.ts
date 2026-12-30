import type {
  AvatarSource,
  ChipColors,
  EditorPreference,
  UpdateUserSettingsInput
} from "@pp/shared"
import type { BetterFetchError } from "better-auth/react"
import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as Reactivity from "effect/reactivity/Reactivity"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"

import { Api } from "@/api/Api"
import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"
import { applySettingsPatch } from "@/features/profile/lib/userSettings"
import { clearBannerRenderCache } from "@/features/projects/lib/bannerRenderCache"
import { authClient } from "@/services/AuthClient"

const meQuery = query("auth", "me", {
  reactivityKeys: [Keys.me()]
})

const meAtom = Atom.optimistic(meQuery)

export const me = () => meAtom

export const signInProviders = query("publicAuth", "signInProviders", {})

export const currentUserId = Atom.make((get) => {
  const viewer = get(meAtom)
  return AsyncResult.isSuccess(viewer) ? viewer.value.id : undefined
})

export const richChipColors = Atom.make((get) => {
  const viewer = get(meAtom)
  return (
    AsyncResult.isSuccess(viewer) && viewer.value.settings.chipColors === "rich"
  )
})

class AuthRequestFailed extends Schema.TaggedError<AuthRequestFailed>()(
  "AuthRequestFailed",
  { cause: Schema.Unknown }
) {}

const authRequest = <T>(
  send: () => Promise<{ data: T; error: AuthClientError | null }>
) =>
  Effect.tryPromise({
    try: async () => {
      const { data, error } = await send()
      if (error) throw error
      return data
    },
    catch: (cause) => new AuthRequestFailed({ cause })
  })

export const sendMagicLink = Api.runtime.fn(
  Effect.fn("sendMagicLink")(function* (
    input: Readonly<{ email: string; callbackURL: string }>
  ) {
    yield* authRequest(() => authClient.signIn.magicLink(input))
  })
)

export const logout = Api.runtime.fn(
  Effect.fn("logout")(function* (_: void) {
    yield* authRequest(() => authClient.signOut())
    yield* Effect.promise(() => clearBannerRenderCache())
  })
)

const publishGithubAuth = Effect.fn("publishGithubAuth")(function* (
  get: Atom.FnContext
) {
  const orgSlug = yield* get.result(me()).pipe(
    Effect.map((user) => user.activeOrgSlug),
    Effect.orElseSucceed(() => null)
  )
  if (orgSlug !== null) {
    yield* Reactivity.invalidate([Keys.githubAuth(orgSlug)])
  }
})

export const connectPersonalGithub = Api.runtime.fn(
  Effect.fn("connectPersonalGithub")(function* (_: void, get) {
    yield* authRequest(() =>
      authClient.linkSocial({
        provider: "github",
        callbackURL: "/settings/profile/connections/github",
        errorCallbackURL: "/settings/profile/connections/github",
        scopes: ["repo", "read:org"]
      })
    )
    yield* publishGithubAuth(get)
  })
)

export const disconnectPersonalGithub = Api.runtime.fn(
  Effect.fn("disconnectPersonalGithub")(function* (_: void, get) {
    const accounts = yield* authRequest(() => authClient.listAccounts())
    const githubAccount = accounts?.find(
      (account) => account.providerId === "github"
    )
    if (githubAccount === undefined) return
    yield* authRequest(() =>
      authClient.unlinkAccount({ accountId: githubAccount.id })
    )
    yield* publishGithubAuth(get)
    yield* Reactivity.invalidate([Keys.me()])
  })
)

const publishMemberAvatar = Effect.fn("publishMemberAvatar")(function* (
  get: Atom.FnContext
) {
  const orgSlug = yield* get.result(me()).pipe(
    Effect.map((user) => user.activeOrgSlug),
    Effect.orElseSucceed(() => null)
  )
  if (orgSlug !== null) {
    yield* Reactivity.invalidate([Keys.orgMembers(orgSlug)])
  }
})

const settingsMutation = <Input>(
  name: string,
  toPatch: (input: Input) => UpdateUserSettingsInput,
  publishOthers: (
    get: Atom.FnContext
  ) => Effect.Effect<void, never, Reactivity.Reactivity> = () => Effect.void
) =>
  viewMutation(meAtom, {
    name,
    predict: (user, input: Input) => applySettingsPatch(user, toPatch(input)),
    call: (client, input, get) =>
      client.auth
        .updateSettings({ payload: toPatch(input) })
        .pipe(Effect.tap(() => publishOthers(get))),
    confirm: (user, settings) => ({ ...user, settings })
  })

export const updateAvatarSource = settingsMutation(
  "updateAvatarSource",
  (avatarSource: AvatarSource) => ({ avatarSource }),
  publishMemberAvatar
)

export const updateEditorPreference = settingsMutation(
  "updateEditorPreference",
  (editorPreference: EditorPreference) => ({ editorPreference })
)

export const updateChipColors = settingsMutation(
  "updateChipColors",
  (chipColors: ChipColors) => ({ chipColors })
)

export const saveTimeZone = viewMutation(meAtom, {
  name: "saveTimeZone",
  predict: (
    user,
    {
      timeZone
    }: Readonly<{ timeZone: string; projectScopes: ReadonlyArray<string> }>
  ) => applySettingsPatch(user, { timeZone }),
  call: (client, { timeZone, projectScopes }) =>
    client.auth.updateSettings({ payload: { timeZone } }).pipe(
      Effect.retry({ times: 3, schedule: Schedule.exponential("1 second") }),
      Effect.tap(() =>
        Reactivity.invalidate(projectScopes.map(Keys.ticketLists))
      )
    ),
  confirm: (user, settings) => ({ ...user, settings })
})

export const setActiveOrganization = Api.runtime.fn(
  Effect.fn("setActiveOrganization")(function* (organizationSlug: string) {
    yield* Api.use((client) =>
      client.org.setActive({ params: { orgSlug: organizationSlug } })
    )
    yield* Reactivity.invalidate([Keys.me()])
  })
)

export type AuthClientError = Pick<
  BetterFetchError,
  "status" | "statusText"
> & {
  code?: string
  message?: string
}
