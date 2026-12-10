import { DEVICE_CODE_GRANT_TYPE } from "@better-auth/oauth-provider"
import type { AuthContext, BetterAuthPlugin } from "better-auth"
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError
} from "better-auth/api"
import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

const ApprovedDeviceCode = Schema.Struct({
  scope: Schema.NullishOr(Schema.String),
  resources: Schema.NullishOr(Schema.Array(Schema.String))
})

const Consent = Schema.Struct({
  id: Schema.String,
  referenceId: Schema.NullishOr(Schema.String)
})

const decodeApproved = Schema.decodeUnknownSync(
  Schema.Array(ApprovedDeviceCode)
)

const decodeConsents = Schema.decodeUnknownSync(Schema.Array(Consent))

const DevicePoll = Schema.Struct({
  grant_type: Schema.Literal(DEVICE_CODE_GRANT_TYPE),
  device_code: Schema.String
})

const decodeDevicePoll = Schema.decodeUnknownOption(DevicePoll)

const PolledDeviceCode = Schema.Struct({
  status: Schema.String,
  userId: Schema.NullishOr(Schema.String),
  expiresAt: Schema.Date
})

const decodePolledDeviceCode = Schema.decodeUnknownOption(PolledDeviceCode)

const userConsent = async (
  adapter: AuthContext["adapter"],
  clientId: string,
  userId: string
) =>
  decodeConsents(
    await adapter.findMany({
      model: "oauthConsent",
      where: [
        { field: "clientId", value: clientId },
        { field: "userId", value: userId }
      ]
    })
  ).find((consent) => !consent.referenceId)

export const onlyDeviceClient = (clientId: string) => (requested: string) => {
  if (requested !== clientId) {
    throw new APIError("BAD_REQUEST", {
      error: "unauthorized_client",
      error_description: "This client can't sign in with a device code."
    })
  }
}

const unionOfApproved = (
  approved: ReadonlyArray<typeof ApprovedDeviceCode.Type>
) => ({
  scopes: [
    ...new Set(
      approved.flatMap((code) => code.scope?.split(/\s+/).filter(Boolean) ?? [])
    )
  ],
  resources: [...new Set(approved.flatMap((code) => code.resources ?? []))]
})

export const deviceApprovalConsent = (clientId: string) =>
  ({
    id: "pp-device-approval-consent",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/token",
          handler: createAuthMiddleware(async (ctx) => {
            const poll = decodeDevicePoll(ctx.body)
            if (Option.isNone(poll)) return
            const code = decodePolledDeviceCode(
              await ctx.context.adapter.findOne({
                model: "deviceCode",
                where: [{ field: "deviceCode", value: poll.value.device_code }]
              })
            )
            if (Option.isNone(code)) return
            const { status, userId, expiresAt } = code.value
            if (status !== "approved" || !userId) return
            if (DateTime.isPastUnsafe(DateTime.fromDateUnsafe(expiresAt)))
              return
            if (await userConsent(ctx.context.adapter, clientId, userId)) return
            throw new APIError("BAD_REQUEST", {
              error: "authorization_pending",
              error_description: "The sign-in is still being approved."
            })
          })
        }
      ],
      after: [
        {
          matcher: (ctx) => ctx.path === "/device/approve",
          handler: createAuthMiddleware(async (ctx) => {
            if (isAPIError(ctx.context.returned)) return
            const session = await getSessionFromCtx(ctx)
            if (!session) return
            const userId = session.user.id
            const { adapter } = ctx.context
            const { scopes, resources } = unionOfApproved(
              decodeApproved(
                await adapter.findMany({
                  model: "deviceCode",
                  where: [
                    { field: "userId", value: userId },
                    { field: "status", value: "approved" },
                    { field: "oauthClientId", value: clientId }
                  ]
                })
              )
            )
            if (scopes.length === 0) return
            const existing = await userConsent(adapter, clientId, userId)
            const now = DateTime.toDate(DateTime.nowUnsafe())
            const fields = {
              scopes,
              resources: resources.length > 0 ? resources : undefined,
              updatedAt: now
            }
            if (existing) {
              await adapter.update({
                model: "oauthConsent",
                where: [{ field: "id", value: existing.id }],
                update: fields
              })
              return
            }
            await adapter.create({
              model: "oauthConsent",
              data: { ...fields, clientId, userId, createdAt: now }
            })
          })
        }
      ]
    }
  }) satisfies BetterAuthPlugin
