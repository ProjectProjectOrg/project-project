import * as BetterAuth from "@pp/core/auth/BetterAuth"
import {
  member,
  oauthClient,
  organization,
  user,
  userSettings
} from "@pp/db/schema"
import {
  AvatarOption,
  DeviceSignIn,
  NotFound,
  Org,
  OrgInvitation,
  OrgMember,
  OrgMembers,
  OrgRole,
  paginateSorted,
  PersonalEverhour,
  PersonalGithub,
  UserInvitation,
  UserSettings,
  AvatarSourceUnavailable,
  defaultChipColors,
  defaultEditorPreference,
  type OrgAssignableRole,
  type UpdateUserSettingsInput,
  type User,
  type UserIdentity,
  type CursorPayload,
  type InviteMemberInput
} from "@pp/shared"
import { APIError } from "better-auth/api"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"

import { orgRoleOf, pendingInvitations } from "../organizations/Handlers"
import {
  acceptAsExistingMember,
  assertNotLastProjectPm,
  AuthInstance,
  keepingAProjectPm
} from "./config"
import { avatarOptions, effectiveAvatarSource } from "./providerAvatar"

const SESSION_CACHE_COOKIE = /\.session_data(\.\d+)?$/

const decodeOrgMember = Schema.decodeEffect(OrgMember)

const decodeOrgMembers = Schema.decodeEffect(OrgMembers)

const decodePersonalGithub = Schema.decodeEffect(PersonalGithub)

const decodePersonalEverhour = Schema.decodeEffect(PersonalEverhour)

const decodeUserSettings = Schema.decodeEffect(UserSettings)

const decodeAvatarOptions = Schema.decodeEffect(Schema.Array(AvatarOption))

const decodeOrgMembership = Schema.decodeEffect(
  Schema.Struct({
    orgSlug: Schema.String,
    role: OrgRole
  })
)

const decodeOrg = Schema.decodeEffect(Org)

const decodeOrgInvitation = Schema.decodeEffect(OrgInvitation)

const decodeUserInvitation = Schema.decodeEffect(UserInvitation)

const decodeInvitationState = Schema.decodeEffect(BetterAuth.InvitationState)

const TransferOutcome = Schema.Union([
  Schema.TaggedStruct("ok", {}),
  Schema.TaggedStruct("not_found", {}),
  Schema.TaggedStruct("forbidden", {}),
  Schema.TaggedStruct("invalid", {})
])

const decodeTransferOutcome = Schema.decodeEffect(TransferOutcome)

const decodeDeviceStatus = Schema.decodeUnknownEffect(
  DeviceSignIn.fields.status
)

const attempt = <A>(thunk: () => Promise<A>) =>
  Effect.tryPromise({
    try: thunk,
    catch: (cause) => new BetterAuth.BetterAuthError({ cause })
  })

export const BetterAuthLive = Layer.effect(
  BetterAuth.BetterAuth,
  Effect.gen(function* () {
    const { auth, db } = yield* AuthInstance

    const checkThenInsert = yield* Semaphore.make(1)

    const publicClientName = Effect.fn("BetterAuth.publicClientName")(
      function* (clientId: string) {
        const rows = yield* attempt(() =>
          db
            .select({ name: oauthClient.name })
            .from(oauthClient)
            .where(eq(oauthClient.clientId, clientId))
            .limit(1)
        )
        return rows[0]?.name ?? null
      }
    )

    const resolveOrgId = Effect.fn("BetterAuth.resolveOrgId")(function* (
      orgSlug: string
    ) {
      const row = yield* attempt(() =>
        db.query.organization.findFirst({
          columns: { id: true },
          where: { slug: orgSlug }
        })
      )
      if (!row) return yield* new NotFound()
      return row.id
    })

    const resolveMemberId = Effect.fn("BetterAuth.resolveMemberId")(function* (
      organizationId: string,
      userId: string
    ) {
      const row = yield* attempt(() =>
        db.query.member.findFirst({
          columns: { id: true },
          where: { organizationId, userId }
        })
      )
      if (!row) return yield* new NotFound()
      return row.id
    })

    const readMember = Effect.fn("BetterAuth.readMember")(function* (
      organizationId: string,
      userId: string
    ) {
      const rows = yield* attempt(() =>
        db
          .select({
            userId: member.userId,
            role: member.role,
            name: user.name,
            email: user.email,
            image: user.image
          })
          .from(member)
          .innerJoin(user, eq(member.userId, user.id))
          .where(
            and(
              eq(member.organizationId, organizationId),
              eq(member.userId, userId)
            )
          )
          .limit(1)
      )
      const first = rows[0]
      if (!first) return yield* new NotFound()
      return yield* decodeOrgMember({
        userId: first.userId,
        role: orgRoleOf(first.role),
        name: first.name,
        email: first.email,
        image: first.image ?? null
      }).pipe(Effect.orDie)
    })

    const readMembers = Effect.fn("BetterAuth.readMembers")(function* (
      request: Request,
      orgSlug: string
    ) {
      const full = yield* attempt(() =>
        auth.api.getFullOrganization({
          asResponse: false,
          query: { organizationSlug: orgSlug },
          headers: request.headers,
          request
        })
      )
      if (!full) return yield* new NotFound()
      const now = DateTime.toDate(yield* DateTime.now)
      return yield* decodeOrgMembers({
        members: full.members.map((row) => ({
          userId: row.userId,
          role: orgRoleOf(row.role),
          name: row.user.name,
          email: row.user.email,
          image: row.user.image ?? null
        })),
        invitations: pendingInvitations(
          full.invitations.filter((invitation) => invitation.expiresAt > now)
        )
      }).pipe(Effect.orDie)
    })

    const transferRoles = Effect.fn("BetterAuth.transferRoles")(function* (
      orgSlug: string,
      toUserId: string,
      selfUserId: string
    ) {
      const raw =
        toUserId === selfUserId
          ? { _tag: "invalid" as const }
          : yield* attempt(() =>
              db.transaction(async (tx) => {
                const rows = await tx
                  .select({
                    organizationId: organization.id,
                    userId: member.userId,
                    role: member.role
                  })
                  .from(organization)
                  .innerJoin(member, eq(member.organizationId, organization.id))
                  .where(
                    and(
                      eq(organization.slug, orgSlug),
                      isNull(organization.deletedAt),
                      inArray(member.userId, [selfUserId, toUserId])
                    )
                  )
                  .for("update")

                const organizationId = rows[0]?.organizationId
                const self = rows.find((row) => row.userId === selfUserId)
                const target = rows.find((row) => row.userId === toUserId)

                if (!organizationId || !self || !target) {
                  return { _tag: "not_found" as const }
                }
                if (orgRoleOf(self.role) !== "owner") {
                  return { _tag: "forbidden" as const }
                }
                if (orgRoleOf(target.role) !== "admin") {
                  return { _tag: "invalid" as const }
                }

                await tx
                  .update(member)
                  .set({ role: "owner" })
                  .where(
                    and(
                      eq(member.organizationId, organizationId),
                      eq(member.userId, toUserId)
                    )
                  )
                await tx
                  .update(member)
                  .set({ role: "admin" })
                  .where(
                    and(
                      eq(member.organizationId, organizationId),
                      eq(member.userId, selfUserId)
                    )
                  )

                return { _tag: "ok" as const }
              })
            )
      const outcome = yield* decodeTransferOutcome(raw).pipe(Effect.orDie)
      return yield* Match.value(outcome).pipe(
        Match.tagsExhaustive({
          ok: () => Effect.void,
          not_found: () => new NotFound(),
          forbidden: () =>
            new BetterAuth.BetterAuthError({
              cause: new APIError("FORBIDDEN", {
                code: "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER",
                message: "Only an organization owner can transfer ownership"
              })
            }),
          invalid: () =>
            new BetterAuth.BetterAuthError({
              cause: new APIError("BAD_REQUEST", {
                code: "ROLE_NOT_FOUND",
                message:
                  "Ownership can only be transferred to an organization admin"
              })
            })
        })
      )
    })

    const setRole = Effect.fn("BetterAuth.setRole")(function* (
      request: Request,
      orgSlug: string,
      userId: string,
      role: string
    ) {
      const organizationId = yield* resolveOrgId(orgSlug)
      const memberId = yield* resolveMemberId(organizationId, userId)
      yield* attempt(() =>
        auth.api.updateMemberRole({
          asResponse: false,
          body: { role, memberId, organizationId },
          headers: request.headers,
          request
        })
      )
      return yield* readMember(organizationId, userId)
    })

    const getPersonalEverhour = Effect.fn("BetterAuth.getPersonalEverhour")(
      function* (userId: string) {
        const row = yield* attempt(() =>
          db.query.userEverhourIntegration.findFirst({
            columns: {
              everhourUserId: true,
              name: true,
              email: true,
              lastVerifiedAt: true,
              lastCheckError: true
            },
            where: { userId }
          })
        )
        return yield* decodePersonalEverhour({
          connected: row !== undefined,
          everhourUserId: row?.everhourUserId ?? null,
          name: row?.name ?? null,
          email: row?.email ?? null,
          lastVerifiedAt: row?.lastVerifiedAt?.toISOString() ?? null,
          lastCheckError: row?.lastCheckError ?? null
        }).pipe(Effect.orDie)
      }
    )

    const readSettings = Effect.fn("BetterAuth.readSettings")(function* (
      userId: string
    ) {
      const row = yield* attempt(() =>
        db.query.userSettings.findFirst({
          columns: {
            avatarSource: true,
            editorPreference: true,
            chipColors: true,
            timeZone: true
          },
          where: { userId }
        })
      )
      return yield* decodeUserSettings({
        avatarSource: row?.avatarSource ?? null,
        editorPreference: row?.editorPreference ?? defaultEditorPreference,
        chipColors: row?.chipColors ?? defaultChipColors,
        timeZone: row?.timeZone ?? null
      }).pipe(Effect.orDie)
    })

    const readLinkedAccounts = Effect.fn("BetterAuth.readLinkedAccounts")(
      function* (userId: string) {
        return yield* attempt(() =>
          db.query.account.findMany({
            columns: { providerId: true, accountId: true, idToken: true },
            where: { userId }
          })
        )
      }
    )

    const readProfile = Effect.fn("BetterAuth.readProfile")(function* (
      userId: string
    ) {
      const [accounts, settings, row] = yield* Effect.all(
        [
          readLinkedAccounts(userId),
          readSettings(userId),
          attempt(() =>
            db.query.user.findFirst({
              columns: { image: true },
              where: { id: userId }
            })
          )
        ],
        { concurrency: "unbounded" }
      )
      const image = row?.image ?? null
      const options = yield* decodeAvatarOptions(avatarOptions(accounts)).pipe(
        Effect.orDie
      )
      return {
        image,
        settings: {
          ...settings,
          avatarSource: effectiveAvatarSource(
            settings.avatarSource,
            image,
            options
          )
        },
        avatarOptions: options,
        personalGithub: yield* decodePersonalGithub({
          connected: accounts.some((account) => account.providerId === "github")
        }).pipe(Effect.orDie)
      }
    })

    const updateSettings = Effect.fn("BetterAuth.updateSettings")(function* (
      userId: string,
      input: UpdateUserSettingsInput
    ) {
      const { avatarSource } = input
      const chosen =
        avatarSource === undefined
          ? undefined
          : avatarOptions(yield* readLinkedAccounts(userId)).find(
              (option) => option.source === avatarSource
            )
      if (avatarSource !== undefined && chosen === undefined) {
        return yield* new AvatarSourceUnavailable({ source: avatarSource })
      }
      const changes = {
        avatarSource: input.avatarSource,
        editorPreference: input.editorPreference,
        chipColors: input.chipColors,
        timeZone:
          input.timeZone === undefined
            ? undefined
            : sql`(select name from pg_timezone_names where name = ${input.timeZone})`
      }
      const updatedAt = DateTime.toDate(yield* DateTime.now)
      yield* attempt(() =>
        db.transaction(async (tx) => {
          await tx
            .insert(userSettings)
            .values({ userId, ...changes })
            .onConflictDoUpdate({
              target: userSettings.userId,
              set: { ...changes, updatedAt }
            })
          if (chosen !== undefined) {
            await tx
              .update(user)
              .set({ image: chosen.image })
              .where(eq(user.id, userId))
          }
        })
      )
      return yield* readSettings(userId)
    })

    const getOrgSlugById = Effect.fn("BetterAuth.getOrgSlugById")(function* (
      organizationId: string | null | undefined
    ) {
      if (!organizationId) return null
      const row = yield* attempt(() =>
        db.query.organization.findFirst({
          columns: { slug: true },
          where: { id: organizationId }
        })
      )
      return row?.slug ?? null
    })

    const me = Effect.fn("BetterAuth.me")(function* (
      identity: UserIdentity,
      activeOrganizationId: string | null | undefined
    ) {
      const [activeOrgSlug, profile, personalEverhour] = yield* Effect.all(
        [
          getOrgSlugById(activeOrganizationId),
          readProfile(identity.id),
          getPersonalEverhour(identity.id)
        ],
        { concurrency: "unbounded" }
      )
      return {
        ...identity,
        image: profile.image,
        activeOrgSlug,
        personalGithub: profile.personalGithub,
        personalEverhour,
        settings: profile.settings,
        avatarOptions: profile.avatarOptions
      } satisfies User
    })

    return BetterAuth.BetterAuth.of({
      handler: Effect.fn("BetterAuth.handler")(function* (request: Request) {
        return yield* Effect.tryPromise({
          try: () => auth.handler(request),
          catch: (cause) => new BetterAuth.BetterAuthError({ cause })
        })
      }),
      getPersonalEverhour,
      getOrgSlugById,
      me,
      updateSettings,
      getSession: Effect.fn("BetterAuth.getSession")(function* (
        headers: Headers,
        options?: Parameters<BetterAuth.BetterAuth["Service"]["getSession"]>[1]
      ) {
        return yield* Effect.tryPromise({
          try: () =>
            auth.api.getSession({
              headers,
              query: options?.revalidate
                ? { disableCookieCache: true, disableRefresh: true }
                : undefined
            }),
          catch: (cause) => new BetterAuth.BetterAuthError({ cause })
        })
      }),
      getSessionWithCookies: Effect.fn("BetterAuth.getSessionWithCookies")(
        function* (headers: Headers) {
          const result = yield* Effect.tryPromise({
            try: () => auth.api.getSession({ headers, returnHeaders: true }),
            catch: (cause) => new BetterAuth.BetterAuthError({ cause })
          })
          return {
            session: result.response,
            cacheCookies: result.headers
              .getSetCookie()
              .filter((cookie) =>
                SESSION_CACHE_COOKIE.test(cookie.slice(0, cookie.indexOf("=")))
              )
          }
        }
      ),
      getGithubAccessToken: Effect.fn("BetterAuth.getGithubAccessToken")(
        function* (userId: string) {
          const row = yield* attempt(() =>
            db.query.account.findFirst({
              columns: { accessToken: true },
              where: { userId, providerId: "github" }
            })
          )
          if (!row?.accessToken) return yield* new BetterAuth.NoGithubToken()
          return row.accessToken
        }
      ),
      listOrganizations: Effect.fn("BetterAuth.listOrganizations")(function* (
        userId: string
      ) {
        const rows = yield* attempt(() =>
          db
            .select({ slug: organization.slug, role: member.role })
            .from(member)
            .innerJoin(organization, eq(member.organizationId, organization.id))
            .where(
              and(eq(member.userId, userId), isNull(organization.deletedAt))
            )
        )
        return yield* Effect.forEach(rows, (row) =>
          decodeOrgMembership({
            orgSlug: row.slug,
            role: orgRoleOf(row.role)
          }).pipe(Effect.orDie)
        )
      }),
      listOrganizationsPaged: Effect.fn("BetterAuth.listOrganizationsPaged")(
        function* (
          userId: string,
          cursor: CursorPayload | undefined,
          limit: number
        ) {
          const rows = yield* attempt(() =>
            db
              .select({
                slug: organization.slug,
                name: organization.name,
                role: member.role
              })
              .from(member)
              .innerJoin(
                organization,
                eq(member.organizationId, organization.id)
              )
              .where(
                and(eq(member.userId, userId), isNull(organization.deletedAt))
              )
          )
          const orgs = yield* Effect.forEach(rows, (row) =>
            decodeOrg({
              slug: row.slug,
              name: row.name,
              role: orgRoleOf(row.role)
            }).pipe(Effect.orDie)
          )
          const sorted = [...orgs].toSorted(
            (a, b) =>
              a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug)
          )
          return paginateSorted(sorted, {
            cursor,
            limit,
            sortKey: (o) => o.name,
            id: (o) => o.slug
          })
        }
      ),
      getOrganization: Effect.fn("BetterAuth.getOrganization")(function* (
        userId: string,
        orgSlug: string
      ) {
        const row = yield* attempt(() =>
          db
            .select({
              slug: organization.slug,
              name: organization.name,
              role: member.role
            })
            .from(member)
            .innerJoin(organization, eq(member.organizationId, organization.id))
            .where(
              and(
                eq(member.userId, userId),
                eq(organization.slug, orgSlug),
                isNull(organization.deletedAt)
              )
            )
            .limit(1)
        )
        const first = row[0]
        if (!first) return yield* new NotFound()
        return yield* decodeOrg({
          slug: first.slug,
          name: first.name,
          role: orgRoleOf(first.role)
        }).pipe(Effect.orDie)
      }),
      submitConsent: Effect.fn("BetterAuth.submitConsent")(function* (
        request: Request,
        input: { accept: boolean; oauth_query: string }
      ) {
        return yield* Effect.tryPromise({
          try: () =>
            auth.api
              .oauth2Consent({
                asResponse: false,
                body: input,
                headers: request.headers,
                request
              })
              .then((result) => ({ redirectURI: result.url })),
          catch: (cause) => new BetterAuth.BetterAuthError({ cause })
        }).pipe((call) => checkThenInsert.withPermit(call))
      }),
      getMembers: Effect.fn("BetterAuth.getMembers")(function* (
        request: Request,
        orgSlug: string
      ) {
        return yield* readMembers(request, orgSlug)
      }),
      renameOrg: Effect.fn("BetterAuth.renameOrg")(function* (
        request: Request,
        orgSlug: string,
        name: string
      ) {
        const organizationId = yield* resolveOrgId(orgSlug)
        yield* attempt(() =>
          auth.api.updateOrganization({
            asResponse: false,
            body: { data: { name }, organizationId },
            headers: request.headers,
            request
          })
        )
      }),
      inviteMember: Effect.fn("BetterAuth.inviteMember")(function* (
        request: Request,
        orgSlug: string,
        input: InviteMemberInput
      ) {
        const organizationId = yield* resolveOrgId(orgSlug)
        const created = yield* attempt(() =>
          auth.api.createInvitation({
            asResponse: false,
            body: {
              email: input.email,
              role: input.role,
              organizationId
            },
            headers: request.headers,
            request
          })
        ).pipe((call) => checkThenInsert.withPermit(call))
        return yield* decodeOrgInvitation({
          id: created.id,
          email: created.email,
          role: orgRoleOf(created.role),
          status: "pending"
        }).pipe(Effect.orDie)
      }),
      updateMemberRole: Effect.fn("BetterAuth.updateMemberRole")(function* (
        request: Request,
        orgSlug: string,
        userId: string,
        role: OrgAssignableRole
      ) {
        return yield* setRole(request, orgSlug, userId, role)
      }),
      removeMember: Effect.fn("BetterAuth.removeMember")(function* (
        request: Request,
        orgSlug: string,
        userId: string
      ) {
        const organizationId = yield* resolveOrgId(orgSlug)
        const memberId = yield* resolveMemberId(organizationId, userId)
        yield* attempt(() =>
          keepingAProjectPm(db, organizationId, userId, () =>
            auth.api.removeMember({
              asResponse: false,
              body: { memberIdOrEmail: memberId, organizationId },
              headers: request.headers,
              request
            })
          )
        )
      }),
      cancelInvitation: Effect.fn("BetterAuth.cancelInvitation")(function* (
        request: Request,
        orgSlug: string,
        invitationId: string
      ) {
        const organizationId = yield* resolveOrgId(orgSlug)
        const row = yield* attempt(() =>
          db.query.invitation.findFirst({
            columns: { organizationId: true },
            where: { id: invitationId }
          })
        )
        if (!row || row.organizationId !== organizationId) {
          return yield* new NotFound()
        }
        yield* attempt(() =>
          auth.api.cancelInvitation({
            asResponse: false,
            body: { invitationId },
            headers: request.headers,
            request
          })
        )
        return undefined
      }),
      transferOwnership: Effect.fn("BetterAuth.transferOwnership")(function* (
        request: Request,
        orgSlug: string,
        toUserId: string,
        selfUserId: string
      ) {
        const session = yield* attempt(() =>
          auth.api.getSession({
            asResponse: false,
            headers: request.headers,
            request
          })
        )
        if (!session || session.user.id !== selfUserId) {
          return yield* new BetterAuth.BetterAuthError({
            cause: new APIError("FORBIDDEN", {
              code: "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER",
              message: "The transfer caller does not match the session"
            })
          })
        }
        const authorization = yield* attempt(() =>
          auth.api.getFullOrganization({
            asResponse: false,
            query: { organizationSlug: orgSlug },
            headers: request.headers,
            request
          })
        )
        if (!authorization) return yield* new NotFound()

        yield* transferRoles(orgSlug, toUserId, selfUserId)
        return yield* readMembers(request, orgSlug)
      }),
      setActiveOrganization: Effect.fn("BetterAuth.setActiveOrganization")(
        function* (request: Request, orgSlug: string) {
          const organizationId = yield* resolveOrgId(orgSlug)
          const { headers } = yield* attempt(() =>
            auth.api.setActiveOrganization({
              body: { organizationId },
              headers: request.headers,
              returnHeaders: true
            })
          )
          return headers.getSetCookie()
        }
      ),
      leaveOrg: Effect.fn("BetterAuth.leaveOrg")(function* (
        request: Request,
        orgSlug: string,
        userId: string
      ) {
        const organizationId = yield* resolveOrgId(orgSlug)
        yield* attempt(() => assertNotLastProjectPm(db, organizationId, userId))
        yield* attempt(() =>
          keepingAProjectPm(db, organizationId, userId, () =>
            auth.api.leaveOrganization({
              asResponse: false,
              body: { organizationId },
              headers: request.headers,
              request
            })
          )
        )
      }),
      listInvitations: Effect.fn("BetterAuth.listInvitations")(function* (
        request: Request
      ) {
        const invitations = yield* attempt(() =>
          auth.api.listUserInvitations({
            asResponse: false,
            headers: request.headers,
            request
          })
        )
        const now = DateTime.toDate(yield* DateTime.now)
        const actionable = invitations.filter(
          (invitation) => invitation.expiresAt > now
        )
        if (actionable.length === 0) return []
        const orgIds = [...new Set(actionable.map((i) => i.organizationId))]
        const inviterIds = [...new Set(actionable.map((i) => i.inviterId))]
        const orgs = yield* attempt(() =>
          db
            .select({
              id: organization.id,
              slug: organization.slug,
              name: organization.name
            })
            .from(organization)
            .where(inArray(organization.id, orgIds))
        )
        const inviters = yield* attempt(() =>
          db
            .select({ id: user.id, email: user.email })
            .from(user)
            .where(inArray(user.id, inviterIds))
        )
        const orgById = new Map(orgs.map((o) => [o.id, o]))
        const inviterById = new Map(inviters.map((u) => [u.id, u.email]))
        return yield* Effect.forEach(
          actionable.flatMap((invitation) => {
            const org = orgById.get(invitation.organizationId)
            if (!org) return []
            return [
              {
                id: invitation.id,
                orgSlug: org.slug,
                orgName: org.name,
                role: orgRoleOf(invitation.role),
                inviterEmail: inviterById.get(invitation.inviterId) ?? null,
                expiresAt: invitation.expiresAt.toISOString(),
                createdAt: invitation.createdAt.toISOString()
              }
            ]
          }),
          (row) => decodeUserInvitation(row).pipe(Effect.orDie)
        )
      }),
      getInvitation: Effect.fn("BetterAuth.getInvitation")(function* (
        request: Request,
        invitationId: string
      ) {
        const found = yield* attempt(() =>
          auth.api.getInvitation({
            asResponse: false,
            query: { id: invitationId },
            headers: request.headers,
            request
          })
        )
        return yield* decodeUserInvitation({
          id: found.id,
          orgSlug: found.organizationSlug,
          orgName: found.organizationName,
          role: orgRoleOf(found.role),
          inviterEmail: found.inviterEmail ?? null,
          expiresAt: found.expiresAt.toISOString(),
          createdAt: found.createdAt.toISOString()
        }).pipe(Effect.orDie)
      }),
      getInvitationState: Effect.fn("BetterAuth.getInvitationState")(function* (
        invitationId: string
      ) {
        const row = yield* attempt(() =>
          db.query.invitation.findFirst({
            columns: { status: true, email: true, expiresAt: true },
            where: { id: invitationId }
          })
        )
        if (!row) return null
        return yield* decodeInvitationState({
          status: row.status,
          email: row.email,
          expiresAt: row.expiresAt
        }).pipe(Effect.orDie)
      }),
      acceptInvitation: Effect.fn("BetterAuth.acceptInvitation")(function* (
        request: Request,
        invitationId: string
      ) {
        const session = yield* attempt(() =>
          auth.api.getSession({ headers: request.headers })
        )
        if (!session) return yield* new NotFound()
        const alreadyMember = yield* attempt(() =>
          acceptAsExistingMember(db, invitationId, session.user)
        )
        const acceptedMember =
          alreadyMember ??
          (yield* attempt(() =>
            auth.api.acceptInvitation({
              asResponse: false,
              body: { invitationId },
              headers: request.headers,
              request
            })
          ))?.member
        if (!acceptedMember) return yield* new NotFound()
        const rows = yield* attempt(() =>
          db
            .select({ slug: organization.slug, name: organization.name })
            .from(organization)
            .where(eq(organization.id, acceptedMember.organizationId))
            .limit(1)
        )
        const org = rows[0]
        if (!org) return yield* new NotFound()
        return yield* decodeOrg({
          slug: org.slug,
          name: org.name,
          role: orgRoleOf(acceptedMember.role)
        }).pipe(Effect.orDie)
      }),
      rejectInvitation: Effect.fn("BetterAuth.rejectInvitation")(function* (
        request: Request,
        invitationId: string
      ) {
        yield* attempt(() =>
          auth.api.rejectInvitation({
            asResponse: false,
            body: { invitationId },
            headers: request.headers,
            request
          })
        )
      }),
      getPublicClientName: publicClientName,
      deviceSignIn: Effect.fn("BetterAuth.deviceSignIn")(function* (
        request: Request,
        userCode: string
      ) {
        const found = yield* attempt(() =>
          auth.api.deviceVerify({
            query: { user_code: userCode },
            headers: request.headers
          })
        )
        if (found.client_id === undefined) {
          return yield* new BetterAuth.BetterAuthError({
            cause: new APIError("BAD_REQUEST", { error: "invalid_request" })
          })
        }
        const signIn: DeviceSignIn = {
          userCode: found.user_code,
          status: yield* decodeDeviceStatus(found.status).pipe(Effect.orDie),
          clientName: yield* publicClientName(found.client_id)
        }
        return signIn
      }),
      decideDeviceSignIn: Effect.fn("BetterAuth.decideDeviceSignIn")(function* (
        request: Request,
        input: { userCode: string; approve: boolean }
      ) {
        const decision = {
          body: { userCode: input.userCode },
          headers: request.headers
        }
        yield* attempt(() =>
          input.approve
            ? auth.api.deviceApprove(decision)
            : auth.api.deviceDeny(decision)
        ).pipe((call) => checkThenInsert.withPermit(call))
      })
    })
  })
)
