import * as schema from "@pp/db/schema"
import type { BetterAuthOptions } from "better-auth"
import { APIError } from "better-auth/api"
import { magicLinkClient, organizationClient } from "better-auth/client/plugins"
import { organization } from "better-auth/plugins"
import { getTestInstance } from "better-auth/test"
import { drizzle } from "drizzle-orm/node-postgres"
import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import { Pool } from "pg"
import { describe, expect, it, vi } from "vitest"

// oxlint-disable-next-line typescript/no-floating-promises, anti-slop/no-module-mocking -- bun hoists vi.mock above the imports, where it cannot be awaited; the real betterAuth writes to the database on creation, and makeAuth has no seam to replace it
vi.mock("better-auth", async () => {
  const actual =
    await vi.importActual<typeof import("better-auth")>("better-auth")
  return {
    ...actual,
    betterAuth: (options: BetterAuthOptions) => ({ options })
  }
})

import {
  lastOrgOwnerBlocked,
  lastProjectPmError,
  makeAuth,
  violatesProjectKeepsAPm
} from "./config"
import { orgAccessControl, orgRoles } from "./orgAccess"

const auth = makeAuth(
  {
    databaseUrl: Redacted.make("postgres://unused"),
    secret: Redacted.make("config-test-secret"),
    baseUrl: Option.none(),
    resourceOrigin: "http://localhost:3000",
    github: Option.some({
      clientId: "github-client",
      clientSecret: Redacted.make("github-secret")
    }),
    google: Option.none(),
    microsoft: Option.none(),
    microsoftTenantId: "common",
    appVersion: "dev"
  },
  drizzle({
    client: new Pool({ connectionString: "postgres://unused" }),
    relations: schema.relations
  })
)

const hookTimestamp = DateTime.toDate(
  DateTime.makeUnsafe("2026-10-23T00:00:00Z")
)
const hookUser = {
  id: "u",
  name: "User",
  email: "u@example.test",
  emailVerified: true,
  createdAt: hookTimestamp,
  updatedAt: hookTimestamp
}
const hookOrganization = {
  id: "o",
  name: "Organization",
  slug: "organization",
  createdAt: hookTimestamp
}
const hookMember = {
  id: "m",
  organizationId: "o",
  userId: "u",
  role: "admin",
  createdAt: hookTimestamp
}

describe("Better Auth plugin wiring", () => {
  it("signs users in through a magic link and marks the email verified", async () => {
    const magicLinkPlugin = configuredPlugin("magic-link")
    const writes: Array<string> = []
    const writeSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        writes.push(String(chunk))
        return true
      })

    try {
      const { client, customFetchImpl, db } = await getTestInstance(
        { plugins: [magicLinkPlugin] },
        {
          disableTestUser: true,
          clientOptions: { plugins: [magicLinkClient()] }
        }
      )

      const { data, error } = await client.signIn.magicLink({
        email: "invited@example.com",
        callbackURL: "/"
      })

      expect(error).toBeNull()
      expect(data?.status).toBe(true)

      const verificationUrl = writes.join("").match(/url=(?<url>\S+)/)
        ?.groups?.url
      expect(verificationUrl).toBeDefined()
      expect(verificationUrl).toContain("/magic-link/verify")

      const response = await customFetchImpl(verificationUrl!, {
        redirect: "manual"
      })
      expect(response.status).toBeGreaterThanOrEqual(300)
      expect(response.status).toBeLessThan(400)

      const user = await db.findOne<{ emailVerified: boolean }>({
        model: "user",
        where: [{ field: "email", value: "invited@example.com" }],
        select: ["emailVerified"]
      })
      expect(user?.emailVerified).toBe(true)
    } finally {
      writeSpy.mockRestore()
    }
  })

  it("won't renew the cached session of a user who was signed out", async () => {
    const { disabledPaths, session } = auth.options
    const { customFetchImpl, db, testUser } = await getTestInstance({
      disabledPaths,
      session
    })
    const post = (
      path: string,
      body: Readonly<{ name: string; email?: string; password?: string }>,
      cookie = ""
    ) =>
      customFetchImpl(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie
        },
        body: JSON.stringify(body)
      })
    const signedIn = await post("/sign-in/email", testUser)
    const cookie = signedIn.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ")
    expect(cookie).toContain("session_data=")
    await db.deleteMany({ model: "session", where: [] })

    const response = await post("/update-user", { name: "Renamed" }, cookie)

    expect(response.headers.getSetCookie()).toEqual([])
  })

  it("rejects invite acceptance when the signed-in recipient email is not verified", async () => {
    const organizationPlugin = testOrganizationPlugin()
    const { client, signInWithTestUser, signInWithUser } =
      await getTestInstance(
        {
          plugins: [organizationPlugin],
          emailAndPassword: {
            enabled: true,
            requireEmailVerification: false
          }
        },
        { clientOptions: { plugins: [organizationClient()] } }
      )

    const owner = await signInWithTestUser()
    let invitationId: string | undefined

    await owner.runWithUser(async () => {
      const { data: organization, error: createError } =
        await client.organization.create({
          name: "Demo",
          slug: "demo"
        })
      expect(createError).toBeNull()

      const { data: invitation, error: inviteError } =
        await client.organization.inviteMember({
          email: "invited@example.com",
          role: "member",
          organizationId: organization!.id
        })
      expect(inviteError).toBeNull()
      invitationId = invitation!.id
    })

    const { error: signUpError } = await client.signUp.email({
      email: "invited@example.com",
      password: "password123",
      name: "Invited User"
    })
    expect(signUpError).toBeNull()

    const invited = await signInWithUser("invited@example.com", "password123")
    const { error } = await client.organization.acceptInvitation({
      invitationId: invitationId!,
      fetchOptions: { headers: invited.headers }
    })

    expect(error?.message).toBe(
      "Email verification required before accepting or rejecting invitation"
    )
  })

  it("disables public self-serve organization creation", () => {
    const orgPlugin = configuredPlugin("organization")
    expect(orgPlugin.options?.allowUserToCreateOrganization).toBe(false)
    expect(orgPlugin.options?.requireEmailVerificationOnInvitation).toBe(true)
  })

  it("keeps organizations from being hard-deleted or re-slugged", async () => {
    const options = configuredPlugin("organization").options
    const hooks = options?.organizationHooks
    expect(options?.disableOrganizationDeletion).toBe(true)
    expect(options?.roles).toBe(orgRoles)
    const update = (
      organization: Readonly<{ name?: string; slug?: string; logo?: string }>
    ) =>
      hooks?.beforeUpdateOrganization?.({
        organization,
        user: hookUser,
        member: hookMember
      })
    await expect(update({ name: "Renamed" })).resolves.toBeUndefined()
    await expect(update({ slug: "elsewhere" })).rejects.toMatchObject({
      body: { code: "ORGANIZATION_FIELD_LOCKED" }
    })
    await expect(update({ name: "X", logo: "x.png" })).rejects.toMatchObject({
      body: { code: "ORGANIZATION_FIELD_LOCKED" }
    })
  })

  it("stores exactly one org role per member and invitation", async () => {
    const hooks = configuredPlugin("organization").options?.organizationHooks
    await expect(
      hooks?.beforeUpdateMemberRole?.({
        member: hookMember,
        newRole: "member,admin",
        user: hookUser,
        organization: hookOrganization
      })
    ).rejects.toMatchObject({ body: { code: "ROLE_NOT_FOUND" } })
    await expect(
      hooks?.beforeCreateInvitation?.({
        invitation: {
          email: "x@example.test",
          role: "admin,member",
          organizationId: "o",
          inviterId: "u"
        },
        inviter: hookUser,
        organization: hookOrganization
      })
    ).rejects.toMatchObject({ body: { code: "ROLE_NOT_FOUND" } })
  })
})

describe("organization owner guard invariants", () => {
  it("blocks demoting the last remaining owner", () => {
    expect(
      lastOrgOwnerBlocked({
        nextRole: "admin",
        targetRole: "owner",
        otherOwnerCount: 0
      })
    ).toBe(true)
  })

  it("blocks removing the last remaining owner", () => {
    expect(
      lastOrgOwnerBlocked({
        nextRole: null,
        targetRole: "owner",
        otherOwnerCount: 0
      })
    ).toBe(true)
  })

  it("allows demoting an owner when another owner remains", () => {
    expect(
      lastOrgOwnerBlocked({
        nextRole: "admin",
        targetRole: "owner",
        otherOwnerCount: 1
      })
    ).toBe(false)
  })

  it("never blocks a promotion to owner", () => {
    expect(
      lastOrgOwnerBlocked({
        nextRole: "owner",
        targetRole: "member",
        otherOwnerCount: 0
      })
    ).toBe(false)
  })
})

describe("project-owner removal guard", () => {
  it("recognises the database's last-pm guard through wrapped causes", () => {
    const pgError = { code: "23000", constraint: "project_keeps_a_pm" }
    expect(
      violatesProjectKeepsAPm(new Error("query", { cause: pgError }))
    ).toBe(true)
    expect(
      violatesProjectKeepsAPm(
        new Error("query", { cause: { constraint: "member_role_check" } })
      )
    ).toBe(false)
    expect(violatesProjectKeepsAPm("boom")).toBe(false)
  })

  it("blocks with a 409 and the owned project slugs", () => {
    const error = lastProjectPmError(["alpha", "beta"])
    expect(error).toBeInstanceOf(APIError)
    expect(error?.statusCode).toBe(409)
    expect(error?.body?.code).toBe("LAST_PROJECT_PM_BLOCKED")
    expect(error?.body).toMatchObject({ projectSlugs: ["alpha", "beta"] })
  })
})

describe("organization role assignment access control", () => {
  it("lets an owner assign owner and blocks admins, and enforces last-owner order", async () => {
    const { client, signInWithTestUser, signInWithUser, db } =
      await getTestInstance(
        {
          plugins: [testOrganizationPlugin()],
          emailAndPassword: {
            enabled: true,
            requireEmailVerification: false
          }
        },
        { clientOptions: { plugins: [organizationClient()] } }
      )

    const owner = await signInWithTestUser()
    let organizationId = ""
    let ownerMemberId = ""

    await owner.runWithUser(async () => {
      const { data, error } = await client.organization.create({
        name: "Acme",
        slug: "acme"
      })
      expect(error).toBeNull()
      organizationId = data!.id
    })

    const ownerMember = await db.findOne<{ id: string }>({
      model: "member",
      where: [
        { field: "organizationId", value: organizationId },
        { field: "userId", value: owner.user.id }
      ],
      select: ["id"]
    })
    ownerMemberId = ownerMember!.id

    await client.signUp.email({
      email: "admin@example.com",
      password: "password123",
      name: "Admin User"
    })
    const adminUser = await db.findOne<{ id: string }>({
      model: "user",
      where: [{ field: "email", value: "admin@example.com" }],
      select: ["id"]
    })
    await db.create({
      model: "member",
      data: {
        organizationId,
        userId: adminUser!.id,
        role: "admin",
        createdAt: DateTime.toDate(DateTime.nowUnsafe())
      }
    })

    await client.signUp.email({
      email: "target@example.com",
      password: "password123",
      name: "Target User"
    })
    const targetUser = await db.findOne<{ id: string }>({
      model: "user",
      where: [{ field: "email", value: "target@example.com" }],
      select: ["id"]
    })
    const targetMember = await db.create<
      Omit<typeof hookMember, "id">,
      { id: string }
    >({
      model: "member",
      data: {
        organizationId,
        userId: targetUser!.id,
        role: "member",
        createdAt: DateTime.toDate(DateTime.nowUnsafe())
      }
    })

    const soleOwnerDemote = await client.organization.updateMemberRole({
      organizationId,
      memberId: ownerMemberId,
      role: "admin",
      fetchOptions: { headers: owner.headers }
    })
    expect(soleOwnerDemote.error).not.toBeNull()

    const admin = await signInWithUser("admin@example.com", "password123")
    const adminPromote = await client.organization.updateMemberRole({
      organizationId,
      memberId: targetMember.id,
      role: "owner",
      fetchOptions: { headers: admin.headers }
    })
    expect(adminPromote.error?.status).toBe(403)

    const ownerPromote = await client.organization.updateMemberRole({
      organizationId,
      memberId: targetMember.id,
      role: "owner",
      fetchOptions: { headers: owner.headers }
    })
    expect(ownerPromote.error).toBeNull()
    expect(ownerPromote.data?.role).toContain("owner")

    const selfDemote = await client.organization.updateMemberRole({
      organizationId,
      memberId: ownerMemberId,
      role: "admin",
      fetchOptions: { headers: owner.headers }
    })
    expect(selfDemote.error).toBeNull()
    expect(selfDemote.data?.role).toBe("admin")
  })
})

type ConfiguredPlugin = NonNullable<typeof auth.options.plugins>[number]

function configuredPlugin<Id extends ConfiguredPlugin["id"]>(id: Id) {
  const plugin = auth.options.plugins?.find(
    (plugin): plugin is Extract<ConfiguredPlugin, Readonly<{ id: Id }>> =>
      plugin.id === id
  )
  if (!plugin) throw new Error(`Missing Better Auth plugin: ${id}`)
  return plugin
}

function testOrganizationPlugin() {
  return organization({
    ac: orgAccessControl,
    roles: orgRoles,
    requireEmailVerificationOnInvitation: true,
    allowUserToCreateOrganization: true
  })
}
