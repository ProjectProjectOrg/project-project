import type { BetterAuthPlugin } from "better-auth"
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError
} from "better-auth/api"
import * as DateTime from "effect/DateTime"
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

// Approving a device code doesn't record an OAuth consent, but bearer auth
// only accepts tokens whose `pp_consent_ids` name a live one. Record it here so
// a device sign-in shows up, and is revoked, like a browser sign-in.
export const deviceApprovalConsent = (clientId: string) =>
  ({
    id: "pp-device-approval-consent",
    hooks: {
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
            const existing = decodeConsents(
              await adapter.findMany({
                model: "oauthConsent",
                where: [
                  { field: "clientId", value: clientId },
                  { field: "userId", value: userId }
                ]
              })
            ).find((consent) => !consent.referenceId)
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
