// THE DATABASE SCHEMA, AS TYPESCRIPT.
// ============================================================================
// drizzle-orm lets you describe Postgres tables as TypeScript values. The
// shape you write here drives three things:
//
//   1. The *generated SQL migrations* (`drizzle-kit generate` reads this file
//      and emits SQL into `src/db/migrations/`).
//   2. The *runtime types* of `db.select().from(projectIndex)` — Drizzle
//      infers what columns each row has, so a row from `projectIndex` is
//      `{ slug: string, ownerId: string, createdAt: Date }` in TypeScript.
//   3. The *insert/update/select APIs* — `db.insert(projectIndex).values({...})`
//      type-checks against this definition.
//
// IMPORTANT — what we put here, and what we don't.
// ----------------------------------------------------------------------------
// `docs/PROJECTPROJECT.md` is opinionated about this:
//
//   > Postgres holds only what *has* to be in a database: identity, sessions,
//   > and a thin index for fast project lookup. Everything else is markdown.
//
// So we declare *only* the `project_index` table here. There will be no
// `tickets` table, no `members` table, no `comments` table. Those live in
// markdown frontmatter.
//
// In Chapter 2 we'll let Better Auth's drizzle adapter add its own tables
// (users, sessions, accounts, verification_tokens) — those will appear in
// this same schema file via `import` of Better Auth's helpers, alongside the
// hand-written `projectIndex`.
//
// CHAPTER 1 GOAL
// ----------------------------------------------------------------------------
// Define `projectIndex` with three columns:
//
//   slug         text, primary key
//   ownerId      text, not null  — references users.id once Chapter 2 adds it
//   createdAt    timestamp, not null, defaults to now()
//
// Then run `bun run db:generate` to produce the first migration, and
// `bun run db:migrate` to apply it against the running Postgres.

import {
  AgentProvider,
  AvatarSource,
  ChipColors,
  EditorPreference,
  type T3CodeModelSelection
} from "@pp/shared"
import type {
  ProjectImport,
  ReferenceKind,
  LinkPreview,
  GitAutomationEvent,
  GitHubInstallationAccount,
  ProjectEvent,
  ProjectEventKind,
  SlackNotification,
  FeedbackReport,
  JiraMigrationConfiguration,
  OrgEverhourConfig,
  ProjectBanner,
  ProjectIconImage,
  TicketActivityChangeEncoded,
  InboxClearedBy,
  InboxEntryKind,
  InboxEntryState,
  InboxEventEncoded,
  TypeKey
} from "@pp/shared"
import { STATUS_PHASES } from "@pp/shared"
import { defineRelations, sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  date,
  check,
  customType,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  integer,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core"

export * from "./auth-schema"
import { invitation, member, organization, user } from "./auth-schema"
import * as authSchema from "./auth-schema"

export type ProjectImportFile = Readonly<{ path: string; content: string }>

export type ProjectImportConfiguration = Readonly<{
  types: ProjectImport["types"]
  name: string
  slug: string
  key: string
  formerKeys: ReadonlyArray<string>
  people: ReadonlyArray<
    Readonly<{ sourceUserId: string; userId: string | null }>
  >
}>

export type ProjectImportAttachment = Readonly<{
  sourceId: string
  id: string
  objectKey: string
  byteSize: number
  contentType: string
  contentHash: string
}>

export type OrgIntegrationConfig = OrgEverhourConfig | Record<string, never>

export const projectIndex = pgTable(
  "project_index",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, {
        onDelete: "cascade"
      }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    icon: text("icon").notNull(),
    color: text("color").notNull(),
    // The generated tile's colouring: one hue or several.
    tone: text("tone", { enum: ["mono", "multi"] })
      .notNull()
      .default("mono"),
    // Multicolour's picked colours (#rrggbb, up to three); none means seeded.
    colors: jsonb("colors")
      .$type<ReadonlyArray<string>>()
      .notNull()
      .default([]),
    banner: jsonb("banner").$type<ProjectBanner>(),
    iconImage: jsonb("icon_image").$type<ProjectIconImage>(),
    estimation: text("estimation", {
      enum: ["off", "points", "tshirt", "time"]
    })
      .notNull()
      .default("off"),
    nextTicketNumber: integer("next_ticket_number").notNull().default(1),
    ticketTypesMigrated: boolean("ticket_types_migrated")
      .notNull()
      .default(false),
    gitAutomationForwardOnly: boolean("git_automation_forward_only")
      .notNull()
      .default(true),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }).defaultNow()
  },
  (table) => [
    unique("project_index_id_organization_uidx").on(
      table.id,
      table.organizationId
    ),
    uniqueIndex("project_index_organization_key_uidx").on(
      table.organizationId,
      table.key
    ),
    uniqueIndex("project_index_organization_slug_uidx").on(
      table.organizationId,
      table.slug
    )
  ]
)

export const projectKey = pgTable(
  "project_key",
  {
    organizationId: text("organization_id").notNull(),
    key: text("key").notNull(),
    projectId: uuid("project_id").notNull(),
    current: boolean("current").notNull()
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.key] }),
    foreignKey({
      name: "project_key_project_fkey",
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projectIndex.id, projectIndex.organizationId]
    }).onDelete("cascade"),
    uniqueIndex("project_key_current_uidx")
      .on(table.projectId)
      .where(sql`${table.current}`)
  ]
)

export const projectRole = pgTable(
  "project_role",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "cascade"
    }),
    name: text("name").notNull(),
    permissions: jsonb("permissions"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (table) => [
    check(
      "project_role_permissions_check",
      sql`(${table.organizationId} is null) = (${table.permissions} is null)`
    )
  ]
)

export const projectMember = pgTable(
  "project_member",
  {
    projectId: uuid("project_id").notNull(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    roleId: text("role_id")
      .notNull()
      .references(() => projectRole.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    foreignKey({
      name: "project_member_project_fkey",
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projectIndex.id, projectIndex.organizationId]
    }).onDelete("cascade"),
    foreignKey({
      name: "project_member_org_member_fkey",
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId]
    }).onDelete("cascade"),
    index("project_member_user_idx").on(table.userId),
    index("project_member_org_user_idx").on(table.organizationId, table.userId)
  ]
)

export const projectInviteGrant = pgTable(
  "project_invite_grant",
  {
    invitationId: text("invitation_id")
      .notNull()
      .references(() => invitation.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => projectRole.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({ columns: [table.invitationId, table.projectId] }),
    index("project_invite_grant_project_idx").on(table.projectId)
  ]
)

export const projectTag = pgTable(
  "project_tag",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [primaryKey({ columns: [t.projectId, t.name] })]
)

export const statusPhase = pgEnum("status_phase", STATUS_PHASES)

export const projectStatus = pgTable(
  "project_status",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    label: text("label").notNull(),
    icon: text("icon").notNull(),
    color: text("color").notNull(),
    phase: statusPhase("phase").notNull(),
    orderKey: text("order_key").notNull(),
    description: text("description"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.slug] }),
    index("project_status_order_idx").on(
      t.projectId,
      t.phase,
      sql`${t.orderKey} collate "C"`
    )
  ]
)

export const projectGitAutomation = pgTable(
  "project_git_automation",
  {
    projectId: uuid("project_id").notNull(),
    event: text("event").$type<GitAutomationEvent>().notNull(),
    statusSlug: text("status_slug").notNull()
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.event] }),
    foreignKey({
      name: "project_git_automation_status_fkey",
      columns: [t.projectId, t.statusSlug],
      foreignColumns: [projectStatus.projectId, projectStatus.slug]
    })
      .onDelete("cascade")
      .onUpdate("cascade")
  ]
)

export const organizationIntegration = pgTable(
  "organization_integration",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text("provider", {
      enum: ["github", "everhour", "s3", "figma", "slack"]
    }).notNull(),
    status: text("status", {
      enum: ["active", "disconnected", "broken"]
    }).notNull(),
    config: jsonb("config").$type<OrgIntegrationConfig>(),
    connectedAt: timestamp("connected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
    lastCheckError: text("last_check_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique("organization_integration_id_org_uidx").on(t.id, t.organizationId),
    uniqueIndex("organization_integration_active_provider_uidx")
      .on(t.organizationId, t.provider)
      .where(sql`${t.status} = 'active' and ${t.provider} <> 'github'`),
    index("organization_integration_org_idx").on(t.organizationId)
  ]
)

export const organizationGithubApp = pgTable(
  "organization_github_app",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    githubAppId: text("github_app_id").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    ownerLogin: text("owner_login"),
    clientId: text("client_id").notNull(),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    tag: text("tag").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    uniqueIndex("organization_github_app_org_app_uidx").on(
      t.organizationId,
      t.githubAppId
    ),
    index("organization_github_app_github_app_idx").on(t.githubAppId)
  ]
)

export const organizationGithubIntegration = pgTable(
  "organization_github_integration",
  {
    organizationIntegrationId: uuid("organization_integration_id")
      .primaryKey()
      .references(() => organizationIntegration.id, { onDelete: "cascade" }),
    githubAppId: uuid("github_app_id").references(
      () => organizationGithubApp.id,
      { onDelete: "cascade" }
    ),
    projectAccess: text("project_access", { enum: ["all", "selected"] })
      .notNull()
      .default("all"),
    installationId: text("installation_id").notNull(),
    githubAccountId: text("github_account_id").notNull(),
    githubAccountLogin: text("github_account_login").notNull(),
    githubAccountType: text("github_account_type", {
      enum: ["User", "Organization"]
    }).notNull(),
    lastWebhookAt: timestamp("last_webhook_at", { withTimezone: true })
  },
  (t) => [
    uniqueIndex("organization_github_integration_installation_uidx").on(
      t.installationId
    ),
    index("organization_github_integration_app_idx").on(t.githubAppId)
  ]
)

export const organizationGithubIntegrationProject = pgTable(
  "organization_github_integration_project",
  {
    organizationIntegrationId: uuid("organization_integration_id")
      .notNull()
      .references(
        () => organizationGithubIntegration.organizationIntegrationId,
        {
          onDelete: "cascade"
        }
      ),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" })
  },
  (t) => [
    primaryKey({ columns: [t.organizationIntegrationId, t.projectId] }),
    index("organization_github_integration_project_project_idx").on(t.projectId)
  ]
)

export const organizationEmail = pgTable("organization_email", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  revision: uuid("revision").notNull().defaultRandom(),
  host: text("host").notNull(),
  port: integer("port").notNull(),
  security: text("security").$type<"tls" | "starttls">().notNull(),
  username: text("username").notNull(),
  senderName: text("sender_name").notNull(),
  senderEmail: text("sender_email").notNull(),
  replyTo: text("reply_to"),
  ciphertext: text("ciphertext").notNull(),
  nonce: text("nonce").notNull(),
  tag: text("tag").notNull(),
  lastTestAt: timestamp("last_test_at", { withTimezone: true }),
  lastTestError:
    text("last_test_error").$type<import("@pp/shared").EmailFailureReason>()
})

export const organizationS3Integration = pgTable(
  "organization_s3_integration",
  {
    organizationIntegrationId: uuid("organization_integration_id")
      .primaryKey()
      .references(() => organizationIntegration.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    bucket: text("bucket").notNull(),
    region: text("region").notNull(),
    keyPrefix: text("key_prefix"),
    forcePathStyle: boolean("force_path_style").notNull().default(true),
    accessKeyId: text("access_key_id").notNull(),
    encryptedSecretKey: text("encrypted_secret_key").notNull(),
    secretKeyNonce: text("secret_key_nonce").notNull(),
    secretKeyTag: text("secret_key_tag").notNull()
  }
)

export const githubAppInstallSession = pgTable(
  "github_app_install_session",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    githubAppId: uuid("github_app_id").references(
      () => organizationGithubApp.id,
      { onDelete: "cascade" }
    ),
    returnProjectId: uuid("return_project_id"),
    returnProjectOrgId: text("return_project_org_id"),
    stateHash: text("state_hash").notNull().unique(),
    installationId: text("installation_id"),
    candidateInstallations: jsonb("candidate_installations").$type<
      ReadonlyArray<GitHubInstallationAccount>
    >(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    foreignKey({
      name: "github_app_install_session_return_project_fkey",
      columns: [t.returnProjectId, t.returnProjectOrgId],
      foreignColumns: [projectIndex.id, projectIndex.organizationId]
    }).onDelete("set null"),
    index("github_app_install_session_org_idx").on(t.organizationId)
  ]
)

export const projectIntegrationLink = pgTable(
  "project_integration_link",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    organizationIntegrationId: uuid("organization_integration_id").notNull(),
    provider: text("provider", {
      enum: ["github", "everhour", "figma", "slack"]
    }).notNull(),
    status: text("status", {
      enum: ["active", "disconnected", "broken"]
    }).notNull(),
    subscribedEvents: jsonb("subscribed_events")
      .$type<ReadonlyArray<ProjectEventKind>>()
      .notNull()
      .default([]),
    connectedAt: timestamp("connected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
    lastCheckError: text("last_check_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique("project_integration_link_id_org_uidx").on(t.id, t.organizationId),
    foreignKey({
      name: "project_integration_link_project_id_organization_id_fkey",
      columns: [t.projectId, t.organizationId],
      foreignColumns: [projectIndex.id, projectIndex.organizationId]
    }).onDelete("cascade"),
    foreignKey({
      name: "project_integration_link_org_integration_id_organization_id_fke",
      columns: [t.organizationIntegrationId, t.organizationId],
      foreignColumns: [
        organizationIntegration.id,
        organizationIntegration.organizationId
      ]
    }).onDelete("cascade"),
    uniqueIndex("project_integration_link_active_provider_uidx")
      .on(t.projectId, t.provider)
      .where(sql`${t.status} = 'active' and ${t.provider} <> 'github'`),
    index("project_integration_link_project_idx").on(t.projectId),
    index("project_integration_link_org_integration_idx").on(
      t.organizationIntegrationId
    )
  ]
)

export const projectGithubRepository = pgTable(
  "project_github_repository",
  {
    projectIntegrationLinkId: uuid("project_integration_link_id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["active", "disconnected", "broken"]
    }).notNull(),
    repoId: text("repo_id").notNull(),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    defaultBranch: text("default_branch").notNull()
  },
  (t) => [
    foreignKey({
      name: "project_github_repository_link_id_organization_id_fkey",
      columns: [t.projectIntegrationLinkId, t.organizationId],
      foreignColumns: [
        projectIntegrationLink.id,
        projectIntegrationLink.organizationId
      ]
    }).onDelete("cascade"),
    uniqueIndex("project_github_repository_active_repo_uidx")
      .on(t.organizationId, t.repoId)
      .where(sql`${t.status} = 'active'`),
    index("project_github_repository_repo_idx").on(t.repoId)
  ]
)

export const githubPullRequestReconciliation = pgTable(
  "github_pull_request_reconciliation",
  {
    repositoryId: text("repository_id").notNull(),
    number: integer("number").notNull(),
    payloadHash: text("payload_hash").notNull().default(""),
    branch: text("branch").notNull(),
    base: text("base").notNull(),
    state: text("state", { enum: ["open", "closed", "merged"] }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    mergedAt: timestamp("merged_at", { withTimezone: true })
  },
  (t) => [
    primaryKey({ columns: [t.repositoryId, t.number] }),
    index("github_pr_reconciliation_branch_idx").on(t.repositoryId, t.branch)
  ]
)

export const githubPullRequest = pgTable(
  "github_pull_request",
  {
    repositoryId: text("repository_id").notNull(),
    number: integer("number").notNull(),
    branch: text("branch").notNull(),
    base: text("base").notNull(),
    state: text("state", { enum: ["open", "closed", "merged"] }).notNull(),
    draft: boolean("draft").notNull(),
    title: text("title").notNull(),
    mergedAt: timestamp("merged_at", { withTimezone: true }),
    checks: text("checks", {
      enum: ["passing", "failing", "pending", "neutral", "none"]
    }),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull()
  },
  (t) => [primaryKey({ columns: [t.repositoryId, t.number] })]
)

export const githubProjectSync = pgTable(
  "github_project_sync",
  {
    projectId: uuid("project_id")
      .primaryKey()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    failures: integer("failures").notNull().default(0),
    tokenStatus: text("token_status", {
      enum: ["ok", "expired", "scope_insufficient"]
    })
      .notNull()
      .default("ok"),
    repoStatus: text("repo_status", {
      enum: ["ok", "gone", "not_connected"]
    })
      .notNull()
      .default("ok"),
    refreshStatus: text("refresh_status", {
      enum: ["fresh", "stale", "rate_limited"]
    }),
    retryAt: timestamp("retry_at", { withTimezone: true })
  },
  (t) => [index("github_project_sync_next_idx").on(t.nextSyncAt)]
)

export const userEverhourIntegration = pgTable("user_everhour_integration", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  encryptedApiKey: text("encrypted_api_key").notNull(),
  apiKeyNonce: text("api_key_nonce").notNull(),
  apiKeyTag: text("api_key_tag").notNull(),
  everhourUserId: text("everhour_user_id").notNull(),
  name: text("name"),
  email: text("email"),
  connectedAt: timestamp("connected_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
  lastCheckError: text("last_check_error")
})

const literalList = (values: ReadonlyArray<string>) =>
  sql.raw(`(${values.map((value) => `'${value}'`).join(", ")})`)

export const userSettings = pgTable(
  "user_settings",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    avatarSource: text("avatar_source").$type<AvatarSource>(),
    editorPreference: text("editor_preference").$type<EditorPreference>(),
    chipColors: text("chip_colors").$type<ChipColors>(),
    timeZone: text("time_zone"),
    t3codePromptTemplate: text("t3code_prompt_template"),
    t3codeModelSelection: jsonb("t3code_model_selection").$type<
      Readonly<{
        instanceId: string
        model: string
        options: Readonly<Record<string, string>>
      }>
    >(),
    t3codeRuntimeMode: text("t3code_runtime_mode", {
      enum: ["approval-required", "auto-accept-edits", "auto", "full-access"]
    }),
    t3codeWorkspace: text("t3code_workspace", { enum: ["worktree", "root"] }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (table) => [
    check(
      "user_settings_avatar_source_check",
      sql`${table.avatarSource} in ${literalList(AvatarSource.literals)}`
    ),
    check(
      "user_settings_editor_preference_check",
      sql`${table.editorPreference} in ${literalList(EditorPreference.literals)}`
    ),
    check(
      "user_settings_chip_colors_check",
      sql`${table.chipColors} in ${literalList(ChipColors.literals)}`
    )
  ]
)

export const projectEverhourIntegration = pgTable(
  "project_everhour_integration",
  {
    projectIntegrationLinkId: uuid("project_integration_link_id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["active", "disconnected", "broken"]
    }).notNull(),
    everhourProjectId: text("everhour_project_id").notNull(),
    everhourProjectName: text("everhour_project_name").notNull(),
    backlogSectionId: text("backlog_section_id"),
    webhookId: text("webhook_id"),
    webhookSecret: text("webhook_secret"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncStatus: text("last_sync_status", { enum: ["ok", "error"] }),
    lastSyncError: text("last_sync_error"),
    lastSyncActorUserId: text("last_sync_actor_user_id"),
    syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
    syncClaimedUntil: timestamp("sync_claimed_until", { withTimezone: true }),
    syncRetryAt: timestamp("sync_retry_at", { withTimezone: true })
  },
  (t) => [
    foreignKey({
      name: "project_everhour_integration_link_id_organization_id_fkey",
      columns: [t.projectIntegrationLinkId, t.organizationId],
      foreignColumns: [
        projectIntegrationLink.id,
        projectIntegrationLink.organizationId
      ]
    }).onDelete("cascade"),
    uniqueIndex("project_everhour_integration_active_project_uidx")
      .on(t.organizationId, t.everhourProjectId)
      .where(sql`${t.status} = 'active'`),
    index("project_everhour_integration_sync_requested_idx")
      .on(t.syncRequestedAt)
      .where(sql`${t.syncRequestedAt} is not null`)
  ]
)

export const everhourSectionLink = pgTable(
  "everhour_section_link",
  {
    projectIntegrationLinkId: uuid("project_integration_link_id").notNull(),
    localKey: text("local_key").notNull(),
    groupId: text("group_id"),
    everhourSectionId: text("everhour_section_id").notNull(),
    name: text("name").notNull(),
    status: text("status", {
      enum: ["active", "archived", "broken"]
    }).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
  },
  (t) => [
    primaryKey({ columns: [t.projectIntegrationLinkId, t.localKey] }),
    foreignKey({
      name: "everhour_section_link_project_link_fkey",
      columns: [t.projectIntegrationLinkId],
      foreignColumns: [projectIntegrationLink.id]
    }).onDelete("cascade")
  ]
)

export const everhourWorkTypeTaskLink = pgTable(
  "everhour_work_type_task_link",
  {
    projectIntegrationLinkId: uuid("project_integration_link_id").notNull(),
    groupId: text("group_id").notNull(),
    workTypeKey: text("work_type_key").notNull(),
    everhourTaskId: text("everhour_task_id").notNull(),
    name: text("name").notNull(),
    status: text("status", {
      enum: ["active", "archived", "broken"]
    }).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
  },
  (t) => [
    primaryKey({
      columns: [t.projectIntegrationLinkId, t.groupId, t.workTypeKey]
    }),
    foreignKey({
      name: "everhour_work_type_task_link_project_link_fkey",
      columns: [t.projectIntegrationLinkId],
      foreignColumns: [projectIntegrationLink.id]
    }).onDelete("cascade")
  ]
)

export const everhourActiveTimer = pgTable(
  "everhour_active_timer",
  {
    everhourUserId: text("everhour_user_id").primaryKey(),
    userId: text("user_id").notNull(),
    projectIntegrationLinkId: uuid("project_integration_link_id").notNull(),
    ticketId: text("ticket_id"),
    groupId: text("group_id").notNull(),
    workTypeKey: text("work_type_key").notNull(),
    everhourTaskId: text("everhour_task_id").notNull(),
    everhourTimerId: text("everhour_timer_id"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull()
  },
  (t) => [
    foreignKey({
      name: "everhour_active_timer_project_link_fkey",
      columns: [t.projectIntegrationLinkId],
      foreignColumns: [projectIntegrationLink.id]
    }).onDelete("cascade"),
    index("everhour_active_timer_user_idx").on(t.userId)
  ]
)

export const everhourTimeAttribution = pgTable(
  "everhour_time_attribution",
  {
    everhourEntryId: text("everhour_entry_id").notNull(),
    everhourTimeId: text("everhour_time_id").notNull(),
    projectIntegrationLinkId: uuid("project_integration_link_id").notNull(),
    ticketId: text("ticket_id"),
    groupId: text("group_id").notNull(),
    workTypeKey: text("work_type_key").notNull(),
    everhourUserId: text("everhour_user_id").notNull(),
    userId: text("user_id").notNull(),
    seconds: integer("seconds").notNull(),
    date: text("date").notNull(),
    origin: text("origin", { enum: ["pp", "everhour"] })
      .notNull()
      .default("pp"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull()
  },
  (t) => [
    primaryKey({ columns: [t.projectIntegrationLinkId, t.everhourEntryId] }),
    foreignKey({
      name: "everhour_time_attribution_project_link_fkey",
      columns: [t.projectIntegrationLinkId],
      foreignColumns: [projectIntegrationLink.id]
    }).onDelete("cascade"),
    index("everhour_time_attribution_ticket_idx").on(
      t.projectIntegrationLinkId,
      t.ticketId
    ),
    index("everhour_time_attribution_time_idx").on(t.everhourTimeId),
    index("everhour_time_attribution_group_idx").on(
      t.projectIntegrationLinkId,
      t.groupId
    )
  ]
)

export const ticketIndex = pgTable(
  "ticket_index",
  {
    organizationId: text("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull(),
    type: text("type").$type<TypeKey>(),
    priority: text("priority", {
      enum: ["low", "med", "high"]
    }).notNull(),
    rank: text("rank").notNull(),
    estimateUnit: text("estimate_unit", {
      enum: ["points", "tshirt", "time"]
    }),
    estimateValue: integer("estimate_value"),
    due: date("due", { mode: "string" }),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    assignees: text("assignees")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    parent: text("parent"),
    sprintId: text("sprint_id"),
    repoId: text("repo_id"),
    movedFrom: text("moved_from")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    branch: text("branch"),
    pr: integer("pr"),
    prState: text("pr_state", { enum: ["open", "closed", "merged"] }),
    prDraft: boolean("pr_draft").notNull().default(false),
    prUpdatedAt: timestamp("pr_updated_at", { withTimezone: true }),
    prBase: text("pr_base"),
    lastTransitionedPr: integer("last_transitioned_pr"),
    ignoredBranches: text("ignored_branches")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    branchDeletedAt: timestamp("branch_deleted_at", { withTimezone: true }),
    checks: text("checks", {
      enum: ["passing", "failing", "pending", "neutral", "none"]
    }),
    checksHeadSha: text("checks_head_sha"),
    checksUpdatedAt: timestamp("checks_updated_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    flagReason: text("flag_reason"),
    flaggedBy: text("flagged_by"),
    flaggedAt: timestamp("flagged_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull()
  },
  (t) => [
    primaryKey({
      columns: [t.projectId, t.ticketId]
    }),
    foreignKey({
      name: "ticket_index_project_id_organization_id_fkey",
      columns: [t.projectId, t.organizationId],
      foreignColumns: [projectIndex.id, projectIndex.organizationId]
    }).onDelete("cascade"),
    index("ticket_index_project_idx").on(t.organizationId, t.projectId),
    index("ticket_index_branch_idx").on(t.projectId, t.branch),
    index("ticket_index_updated_idx").on(t.projectId, t.updatedAt),
    index("ticket_index_assignees_idx").using("gin", t.assignees),
    index("ticket_index_moved_from_idx").using("gin", t.movedFrom),
    index("ticket_index_parent_idx").on(t.projectId, t.parent),
    index("ticket_index_sprint_idx").on(t.projectId, t.sprintId),
    index("ticket_index_rank_idx").on(t.projectId, sql`${t.rank} collate "C"`),
    index("ticket_index_title_trgm_idx").using(
      "gin",
      sql`replace(lower(${t.title}), 'ς', 'σ') gin_trgm_ops`
    ),
    index("ticket_index_ticket_id_trgm_idx").using(
      "gin",
      sql`lower(${t.ticketId}) gin_trgm_ops`
    ),
    index("ticket_index_tags_idx").using("gin", t.tags),
    index("ticket_index_active_status_idx")
      .on(t.projectId, t.status, sql`${t.rank} collate "C"`, t.ticketId)
      .where(sql`${t.archivedAt} is null`),
    index("ticket_index_active_parent_idx")
      .on(t.projectId, t.parent, t.ticketId, t.status, t.sprintId)
      .where(sql`${t.archivedAt} is null and ${t.parent} is not null`),
    index("ticket_index_active_sprint_idx")
      .on(
        t.projectId,
        t.sprintId,
        t.status,
        sql`${t.rank} collate "C"`,
        t.ticketId
      )
      .where(sql`${t.archivedAt} is null and ${t.sprintId} is not null`),
    index("ticket_index_active_created_by_idx")
      .on(t.projectId, t.createdBy)
      .where(sql`${t.archivedAt} is null`),
    index("ticket_index_active_type_idx")
      .on(t.projectId, t.type)
      .where(sql`${t.archivedAt} is null`),
    index("ticket_index_active_updated_idx")
      .on(
        t.projectId,
        t.updatedAt.desc().nullsFirst(),
        t.ticketId.desc().nullsFirst()
      )
      .where(sql`${t.archivedAt} is null`),
    index("ticket_index_active_created_idx")
      .on(
        t.projectId,
        t.createdAt.desc().nullsFirst(),
        t.ticketId.desc().nullsFirst()
      )
      .where(sql`${t.archivedAt} is null`),
    index("ticket_index_merged_pr_base_idx")
      .on(t.projectId, t.prBase)
      .where(sql`${t.prState} = 'merged'`),
    index("ticket_index_active_branch_idx")
      .on(t.projectId, t.ticketId)
      .where(sql`${t.branch} is not null and ${t.archivedAt} is null`)
  ]
)

export const ticketBranch = pgTable(
  "ticket_branch",
  {
    projectId: uuid("project_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    branch: text("branch").notNull(),
    position: integer("position").notNull(),
    base: text("base"),
    pr: integer("pr"),
    prState: text("pr_state", { enum: ["open", "closed", "merged"] }),
    prDraft: boolean("pr_draft").notNull().default(false),
    landed: boolean("landed").notNull().default(false)
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.ticketId, t.branch] }),
    foreignKey({
      name: "ticket_branch_ticket_fkey",
      columns: [t.projectId, t.ticketId],
      foreignColumns: [ticketIndex.projectId, ticketIndex.ticketId]
    }).onDelete("cascade"),
    index("ticket_branch_branch_idx").on(t.projectId, t.branch),
    index("ticket_branch_base_idx").on(t.projectId, t.base)
  ]
)

export const githubTicketSync = pgTable(
  "github_ticket_sync",
  {
    projectId: uuid("project_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }),
    priority: integer("priority").notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    failures: integer("failures").notNull().default(0)
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.ticketId] }),
    foreignKey({
      name: "github_ticket_sync_ticket_fkey",
      columns: [t.projectId, t.ticketId],
      foreignColumns: [ticketIndex.projectId, ticketIndex.ticketId]
    }).onDelete("cascade"),
    index("github_ticket_sync_due_idx")
      .on(t.nextCheckAt)
      .where(sql`${t.nextCheckAt} is not null`)
  ]
)

export const githubInstallationBudget = pgTable("github_installation_budget", {
  installationId: text("installation_id").primaryKey(),
  limit: integer("limit").notNull(),
  remaining: integer("remaining").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull()
})

export const ticketRelationIndex = pgTable(
  "ticket_relation_index",
  {
    projectId: uuid("project_id").notNull(),
    fromTicketId: text("from_ticket_id").notNull(),
    toTicketId: text("to_ticket_id").notNull(),
    kind: text("kind", {
      enum: ["blocked_by", "related", "duplicate_of"]
    }).notNull()
  },
  (t) => [
    primaryKey({
      columns: [t.projectId, t.fromTicketId, t.toTicketId, t.kind]
    }),
    foreignKey({
      name: "ticket_relation_index_from_ticket_fkey",
      columns: [t.projectId, t.fromTicketId],
      foreignColumns: [ticketIndex.projectId, ticketIndex.ticketId]
    }).onDelete("cascade"),
    index("ticket_relation_index_from_kind_idx").on(
      t.projectId,
      t.fromTicketId,
      t.kind,
      t.toTicketId
    ),
    index("ticket_relation_index_to_idx").on(
      t.projectId,
      t.toTicketId,
      t.kind,
      t.fromTicketId
    )
  ]
)

export const docSpace = pgTable(
  "doc_space",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["personal", "general", "project"] }).notNull(),
    projectId: uuid("project_id").references(() => projectIndex.id, {
      onDelete: "cascade"
    }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" })
  },
  (t) => [
    check(
      "doc_space_owner_check",
      sql`(${t.kind} = 'general' and ${t.projectId} is null and ${t.userId} is null)
        or (${t.kind} = 'personal' and ${t.projectId} is null and ${t.userId} is not null)
        or (${t.kind} = 'project' and ${t.projectId} is not null and ${t.userId} is null)`
    ),
    uniqueIndex("doc_space_general_uidx")
      .on(t.organizationId)
      .where(sql`${t.kind} = 'general'`),
    uniqueIndex("doc_space_personal_uidx")
      .on(t.organizationId, t.userId)
      .where(sql`${t.kind} = 'personal'`),
    uniqueIndex("doc_space_project_uidx")
      .on(t.projectId)
      .where(sql`${t.kind} = 'project'`)
  ]
)

export const docIndex = pgTable(
  "doc_index",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => docSpace.id, { onDelete: "cascade" }),
    docId: text("doc_id").notNull(),
    parentId: text("parent_id"),
    title: text("title").notNull(),
    path: text("path").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    pinned: boolean("pinned").notNull().default(false)
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.docId] }),
    uniqueIndex("doc_index_path_uidx").on(t.spaceId, sql`lower(${t.path})`)
  ]
)

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value)
})

export const docRoom = pgTable(
  "doc_room",
  {
    organizationId: text("organization_id").notNull(),
    docId: text("doc_id").notNull(),
    state: bytea("state").notNull(),
    incarnation: text("incarnation").notNull(),
    seedContract: integer("seed_contract").notNull(),
    version: integer("version").notNull(),
    fileHash: text("file_hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.docId] }),
    foreignKey({
      name: "doc_room_doc_fkey",
      columns: [t.organizationId, t.docId],
      foreignColumns: [docIndex.organizationId, docIndex.docId]
    }).onDelete("cascade")
  ]
)

export const docRoomRecord = pgTable(
  "doc_room_record",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id").notNull(),
    docId: text("doc_id").notNull(),
    userId: text("user_id").notNull(),
    generation: text("generation"),
    text: text("text").notNull(),
    state: bytea("state").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index("doc_room_record_doc_idx").on(t.organizationId, t.docId, t.userId),
    foreignKey({
      name: "doc_room_record_doc_fkey",
      columns: [t.organizationId, t.docId],
      foreignColumns: [docIndex.organizationId, docIndex.docId]
    }).onDelete("cascade")
  ]
)

export const commentIndex = pgTable(
  "comment_index",
  {
    id: text("id").primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    ticketId: text("ticket_id").notNull(),
    origin: text("origin", {
      enum: ["native", "jira", "projectproject"]
    }).notNull(),
    authorKind: text("author_kind", { enum: ["user", "imported"] }).notNull(),
    authorId: text("author_id").references(() => user.id),
    importedName: text("imported_name"),
    importedSource: text("imported_source", {
      enum: ["jira", "projectproject"]
    }),
    importedId: text("imported_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true })
  },
  (t) => [
    check(
      "comment_index_attribution_check",
      sql`(
        ${t.authorKind} = 'user'
        and ${t.authorId} is not null
        and ${t.importedName} is null
        and ${t.importedSource} is null
        and ${t.importedId} is null
      ) or (
        ${t.authorKind} = 'imported'
        and ${t.authorId} is null
        and ${t.importedName} is not null
        and ${t.importedSource} is not null
        and ${t.importedId} is not null
      )`
    ),
    check(
      "comment_index_origin_check",
      sql`${t.origin} <> 'native' or ${t.authorKind} = 'user'`
    ),
    index("comment_index_ticket_idx").on(t.projectId, t.ticketId, t.createdAt),
    index("comment_index_author_idx").on(
      t.authorId,
      t.projectId,
      t.ticketId,
      t.createdAt.desc().nullsFirst()
    )
  ]
)

export const ticketActivity = pgTable(
  "ticket_activity",
  {
    id: uuid("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    ticketId: text("ticket_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    actorKind: text("actor_kind", {
      enum: ["user", "agent", "system", "imported"]
    }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "cascade"
    }),
    actorClientId: text("actor_client_id"),
    actorClientName: text("actor_client_name"),
    actorSource: text("actor_source", {
      enum: ["github", "automation", "import", "t3code"]
    }),
    importedName: text("imported_name"),
    importedSource: text("imported_source", {
      enum: ["jira", "projectproject"]
    }),
    importedId: text("imported_id"),
    cause: text("cause", {
      enum: [
        "status_removed",
        "tag_deleted",
        "member_removed",
        "sprint_completed",
        "group_deleted",
        "git_automation"
      ]
    }),
    change: jsonb("change").$type<TicketActivityChangeEncoded>().notNull()
  },
  (t) => [
    check(
      "ticket_activity_actor_check",
      sql`(
        ${t.actorKind} = 'user'
        and ${t.actorUserId} is not null
        and ${t.actorClientId} is null
        and ${t.actorClientName} is null
        and ${t.actorSource} is null
      ) or (
        ${t.actorKind} = 'agent'
        and ${t.actorUserId} is not null
        and ${t.actorClientId} is not null
        and ${t.actorClientName} is not null
        and ${t.actorSource} is null
      ) or (
        ${t.actorKind} = 'system'
        and ${t.actorUserId} is null
        and ${t.actorClientId} is null
        and ${t.actorClientName} is null
        and ${t.actorSource} is not null
      ) or (
        ${t.actorKind} = 'imported'
        and ${t.actorUserId} is null
        and ${t.actorClientId} is null
        and ${t.actorClientName} is null
        and ${t.actorSource} is null
      )`
    ),
    check(
      "ticket_activity_imported_actor_check",
      sql`(${t.actorKind} = 'imported') = (
        ${t.importedName} is not null
        and ${t.importedSource} is not null
        and ${t.importedId} is not null
      )`
    ),
    index("ticket_activity_ticket_idx").on(
      t.projectId,
      t.ticketId,
      t.occurredAt,
      t.seq
    ),
    index("ticket_activity_ticket_kind_idx").on(
      t.projectId,
      t.ticketId,
      sql`(${t.change}->>'kind')`,
      t.occurredAt,
      t.seq
    ),
    index("ticket_activity_project_kind_idx").on(
      t.projectId,
      sql`(${t.change}->>'kind')`,
      t.occurredAt,
      t.ticketId
    ),
    index("ticket_activity_actor_user_idx")
      .on(t.actorUserId)
      .where(sql`${t.actorUserId} is not null`)
  ]
)

export const ticketUserActivity = pgTable(
  "ticket_user_activity",
  {
    projectId: uuid("project_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    userId: text("user_id").notNull(),
    lastCommentAt: timestamp("last_comment_at", { withTimezone: true }),
    assignedEventId: uuid("assigned_event_id").references(
      () => ticketActivity.id,
      { onDelete: "set null" }
    ),
    statusEventId: uuid("status_event_id").references(() => ticketActivity.id, {
      onDelete: "set null"
    }),
    nonGitStatusEventId: uuid("non_git_status_event_id").references(
      () => ticketActivity.id,
      { onDelete: "set null" }
    ),
    archived: boolean("archived").notNull().default(false),
    ticketUpdatedAt: timestamp("ticket_updated_at", {
      withTimezone: true
    }).notNull(),
    activityAt: timestamp("activity_at", { withTimezone: true }),
    nonGitActivityAt: timestamp("non_git_activity_at", { withTimezone: true })
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.ticketId, t.userId] }),
    foreignKey({
      name: "ticket_user_activity_ticket_fkey",
      columns: [t.projectId, t.ticketId],
      foreignColumns: [ticketIndex.projectId, ticketIndex.ticketId]
    }).onDelete("cascade"),
    index("ticket_user_activity_recent_idx")
      .on(
        t.userId,
        t.projectId,
        sql`${t.activityAt} desc nulls last`,
        t.ticketUpdatedAt.desc(),
        t.ticketId.desc()
      )
      .where(sql`${t.archived} = false`),
    index("ticket_user_activity_recent_non_git_idx")
      .on(
        t.userId,
        t.projectId,
        sql`${t.nonGitActivityAt} desc nulls last`,
        t.ticketUpdatedAt.desc(),
        t.ticketId.desc()
      )
      .where(sql`${t.archived} = false`)
  ]
)

export const ticketSubscription = pgTable(
  "ticket_subscription",
  {
    projectId: uuid("project_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    userId: text("user_id").notNull(),
    subscribed: boolean("subscribed").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.ticketId, t.userId] }),
    foreignKey({
      name: "ticket_subscription_project_member_fkey",
      columns: [t.projectId, t.userId],
      foreignColumns: [projectMember.projectId, projectMember.userId]
    }).onDelete("cascade"),
    index("ticket_subscription_user_idx").on(t.userId, t.projectId)
  ]
)

export type TicketActivityRow = typeof ticketActivity.$inferInsert
export type TicketActivityOutboxActor = Readonly<
  Pick<
    TicketActivityRow,
    "actorUserId" | "actorClientId" | "actorClientName" | "actorSource"
  > & {
    actorKind: Exclude<TicketActivityRow["actorKind"], "imported">
  }
>

export type InboxResolution =
  | Readonly<{ kind: "finished" }>
  | Readonly<{ kind: "unassigned"; userId: string }>
  | Readonly<{ kind: "replied"; userId: string; threadId: string }>

export type StagedInboxDelivery = Readonly<{
  userId: string
  key: string
  event: InboxEventEncoded
  commentId: string | null
}>

export type StagedInbox = Readonly<{
  version: 2
  ticketId: string
  occurredAt: string
  actor: TicketActivityOutboxActor
  notify: boolean
  readBy: boolean
  direct: ReadonlyArray<StagedInboxDelivery>
  subscribers: ReadonlyArray<InboxEventEncoded>
  resolve: ReadonlyArray<InboxResolution>
  unblockWith: ReadonlyArray<string> | null
}>

export const inboxEntry = pgTable(
  "inbox_entry",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull(),
    ticketId: text("ticket_id").notNull(),
    userId: text("user_id").notNull(),
    key: text("key").notNull(),
    kind: text("kind").$type<InboxEntryKind>().notNull(),
    state: text("state").$type<InboxEntryState>().notNull(),
    clearedBy: text("cleared_by").$type<InboxClearedBy>(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    revision: integer("revision").notNull().default(1),
    readRevision: integer("read_revision").notNull().default(0),
    eventCount: integer("event_count").notNull().default(1),
    latest: jsonb("latest").$type<InboxEventEncoded>().notNull(),
    latestAt: timestamp("latest_at", { withTimezone: true }).notNull(),
    commentId: text("comment_id"),
    actorKind: text("actor_kind", {
      enum: ["user", "agent", "system"]
    }).notNull(),
    actorUserId: text("actor_user_id"),
    actorClientId: text("actor_client_id"),
    actorClientName: text("actor_client_name"),
    actorSource: text("actor_source", {
      enum: ["github", "automation", "import", "t3code"]
    }),
    readByClientName: text("read_by_client_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique("inbox_entry_key_uidx").on(t.projectId, t.ticketId, t.userId, t.key),
    foreignKey({
      name: "inbox_entry_project_member_fkey",
      columns: [t.projectId, t.userId],
      foreignColumns: [projectMember.projectId, projectMember.userId]
    }).onDelete("cascade"),
    index("inbox_entry_user_idx").on(t.userId, t.state, t.latestAt),
    index("inbox_entry_user_active_idx")
      .on(t.userId, t.latestAt, t.id)
      .where(sql`${t.state} <> 'cleared'`),
    index("inbox_entry_user_latest_idx").on(t.userId, t.latestAt, t.id),
    index("inbox_entry_project_member_idx").on(t.projectId, t.userId),
    index("inbox_entry_user_unread_idx")
      .on(t.userId, t.projectId)
      .where(sql`${t.state} = 'unread'`)
  ]
)

export const sidebarPin = pgTable(
  "sidebar_pin",
  {
    userId: text("user_id").notNull(),
    organizationId: text("organization_id").notNull(),
    // Null for a doc outside any project.
    projectId: uuid("project_id"),
    kind: text("kind", {
      enum: ["ticket", "sprint", "view", "personalView", "doc"]
    }).notNull(),
    ref: text("ref").notNull(),
    orderKey: text("order_key").notNull(),
    // A personal view's definition; null for every other kind.
    definition: jsonb("definition"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique("sidebar_pin_target_key")
      .on(t.userId, t.organizationId, t.projectId, t.kind, t.ref)
      .nullsNotDistinct(),
    check(
      "sidebar_pin_project_check",
      sql`${t.projectId} is not null or ${t.kind} = 'doc'`
    ),
    foreignKey({
      name: "sidebar_pin_project_fkey",
      columns: [t.projectId, t.organizationId],
      foreignColumns: [projectIndex.id, projectIndex.organizationId]
    }).onDelete("cascade"),
    foreignKey({
      name: "sidebar_pin_org_member_fkey",
      columns: [t.organizationId, t.userId],
      foreignColumns: [member.organizationId, member.userId]
    }).onDelete("cascade"),
    index("sidebar_pin_user_org_idx").on(t.userId, t.organizationId),
    index("sidebar_pin_target_idx").on(t.projectId, t.kind, t.ref)
  ]
)
export type TicketActivityOutboxRow = Readonly<
  Omit<TicketActivityRow, "occurredAt" | "actorKind"> & {
    occurredAt: string
    actorKind: TicketActivityOutboxActor["actorKind"]
  }
>

export const organizationSlackIntegration = pgTable(
  "organization_slack_integration",
  {
    organizationIntegrationId: uuid("organization_integration_id")
      .primaryKey()
      .references(() => organizationIntegration.id, { onDelete: "cascade" }),
    teamId: text("team_id").notNull().unique(),
    teamName: text("team_name").notNull(),
    appId: text("app_id").notNull().unique(),
    botUserId: text("bot_user_id").notNull(),
    clientId: text("client_id").notNull(),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    tag: text("tag").notNull()
  }
)

export const projectSlackIntegration = pgTable("project_slack_integration", {
  projectIntegrationLinkId: uuid("project_integration_link_id")
    .primaryKey()
    .references(() => projectIntegrationLink.id, { onDelete: "cascade" }),
  channelId: text("channel_id").notNull(),
  channelName: text("channel_name").notNull()
})

export const userSlackIntegration = pgTable(
  "user_slack_integration",
  {
    organizationIntegrationId: uuid("organization_integration_id")
      .notNull()
      .references(
        () => organizationSlackIntegration.organizationIntegrationId,
        { onDelete: "cascade" }
      ),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    slackUserId: text("slack_user_id").notNull(),
    displayName: text("display_name").notNull()
  },
  (t) => [
    primaryKey({ columns: [t.organizationIntegrationId, t.userId] }),
    uniqueIndex("user_slack_identity_uidx").on(
      t.organizationIntegrationId,
      t.slackUserId
    )
  ]
)

export const slackOauthState = pgTable("slack_oauth_state", {
  stateHash: text("state_hash").primaryKey(),
  organizationIntegrationId: uuid("organization_integration_id")
    .notNull()
    .references(() => organizationSlackIntegration.organizationIntegrationId, {
      onDelete: "cascade"
    }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  sessionHash: text("session_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull()
})

export const projectIntegrationEvent = pgTable(
  "project_integration_event",
  {
    id: text("id").primaryKey(),
    projectIntegrationLinkId: uuid("project_integration_link_id")
      .notNull()
      .references(() => projectIntegrationLink.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<typeof ProjectEvent.Encoded>().notNull(),
    actorId: text("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    consumedAt: timestamp("consumed_at", { withTimezone: true })
  },
  (t) => [
    index("project_integration_event_pending_idx")
      .on(t.projectIntegrationLinkId)
      .where(sql`${t.consumedAt} is null`)
  ]
)

export const slackNotification = pgTable(
  "slack_notification",
  {
    id: text("id").primaryKey(),
    projectIntegrationLinkId: uuid("project_integration_link_id")
      .notNull()
      .references(() => projectIntegrationLink.id, { onDelete: "cascade" }),
    payload: jsonb("payload")
      .$type<typeof SlackNotification.Encoded>()
      .notNull(),
    actorId: text("actor_id"),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error")
  },
  (t) => [index("slack_notification_dispatch_idx").on(t.dispatchedAt)]
)

export const feedbackOutbox = pgTable(
  "feedback_outbox",
  {
    id: text("id").primaryKey(),
    payload: jsonb("payload").$type<typeof FeedbackReport.Encoded>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error")
  },
  (t) => [index("feedback_outbox_dispatch_idx").on(t.dispatchedAt)]
)

export const feedbackAttachment = pgTable(
  "feedback_attachment",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    outboxId: text("outbox_id").references(() => feedbackOutbox.id, {
      onDelete: "cascade"
    }),
    objectKey: text("object_key").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index("feedback_attachment_outbox_idx").on(t.outboxId),
    index("feedback_attachment_unclaimed_idx").on(t.createdAt)
  ]
)

export const feedbackReceipt = pgTable("feedback_receipt", {
  reportId: text("report_id").primaryKey(),
  ticketId: text("ticket_id"),
  verbatim: boolean("verbatim").notNull().default(false),
  receivedAt: timestamp("received_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true })
})

export const ticketActivityOutbox = pgTable(
  "ticket_activity_outbox",
  {
    batchId: uuid("batch_id").primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    documentKind: text("document_kind", {
      enum: ["ticket", "group"]
    }).notNull(),
    documentId: text("document_id").notNull(),
    contentHash: text("content_hash").notNull(),
    integrationEvents: jsonb("integration_events")
      .$type<
        ReadonlyArray<
          Readonly<{
            id: string
            linkId: string
            event: typeof ProjectEvent.Encoded
            actorId: string | null
          }>
        >
      >()
      .notNull()
      .default([]),
    rows: jsonb("rows")
      .$type<ReadonlyArray<TicketActivityOutboxRow>>()
      .notNull(),
    subscriptions: jsonb("subscriptions")
      .$type<
        ReadonlyArray<
          Readonly<{
            ticketId: string
            userId: string
            overridesUnsubscribe: boolean
          }>
        >
      >()
      .notNull()
      .default([]),
    inbox: jsonb("inbox").$type<StagedInbox | null>(),
    held: boolean("held").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index("ticket_activity_outbox_document_idx").on(
      t.projectId,
      t.documentKind,
      t.documentId
    )
  ]
)

export const attachmentIndex = pgTable(
  "attachment_index",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    orgSlug: text("org_slug").notNull(),
    projectId: uuid("project_id").references(() => projectIndex.id, {
      onDelete: "set null"
    }),
    spaceId: uuid("space_id").references(() => docSpace.id, {
      onDelete: "set null"
    }),
    objectKey: text("object_key").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    contentHash: text("content_hash"),
    status: text("status", { enum: ["pending", "live", "orphaned"] })
      .notNull()
      .default("pending"),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
    committedAt: timestamp("committed_at", {
      withTimezone: true,
      precision: 3
    }),
    orphanedAt: timestamp("orphaned_at", { withTimezone: true, precision: 3 })
  },
  (t) => [
    check(
      "attachment_index_home_check",
      sql`${t.projectId} is null or ${t.spaceId} is null`
    ),
    index("attachment_index_space_idx").on(t.spaceId),
    index("attachment_index_project_idx").on(t.projectId),
    index("attachment_index_status_idx").on(t.status),
    index("attachment_index_org_created_idx").on(t.organizationId, t.createdAt),
    index("attachment_index_org_size_idx").on(t.organizationId, t.byteSize),
    index("attachment_index_object_key_idx").on(t.objectKey),
    index("attachment_index_dedupe_idx").on(
      t.orgSlug,
      t.contentHash,
      t.byteSize
    )
  ]
)

export const attachmentReference = pgTable(
  "attachment_reference",
  {
    attachmentId: text("attachment_id")
      .notNull()
      .references(() => attachmentIndex.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projectIndex.id, {
      onDelete: "cascade"
    }),
    holderKind: text("holder_kind", {
      enum: ["ticket", "doc", "project_image"]
    }).notNull(),
    holderId: text("holder_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique("attachment_reference_holder_key")
      .on(
        t.attachmentId,
        t.organizationId,
        t.projectId,
        t.holderKind,
        t.holderId
      )
      .nullsNotDistinct(),
    check(
      "attachment_reference_project_check",
      sql`${t.projectId} is not null or ${t.holderKind} = 'doc'`
    ),
    index("attachment_reference_doc_idx")
      .on(t.organizationId, t.holderId)
      .where(sql`${t.holderKind} = 'doc'`),
    index("attachment_reference_holder_idx").on(
      t.projectId,
      t.holderKind,
      t.holderId
    ),
    index("attachment_reference_attachment_idx").on(t.attachmentId)
  ]
)

export const userFigmaIntegration = pgTable("user_figma_integration", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  accessTokenNonce: text("access_token_nonce").notNull(),
  accessTokenTag: text("access_token_tag").notNull(),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  refreshTokenNonce: text("refresh_token_nonce").notNull(),
  refreshTokenTag: text("refresh_token_tag").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  figmaUserId: text("figma_user_id").notNull(),
  handle: text("handle"),
  email: text("email"),
  connectedAt: timestamp("connected_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
  lastCheckError: text("last_check_error")
})

export const userFigmaOauthState = pgTable(
  "user_figma_oauth_state",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    stateHash: text("state_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [index("user_figma_oauth_state_user_idx").on(t.userId)]
)

export const userT3codeIntegration = pgTable("user_t3code_integration", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  mcpUrl: text("mcp_url").notNull(),
  issuer: text("issuer").notNull(),
  revocationEndpoint: text("revocation_endpoint"),
  clientId: text("client_id").notNull(),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  accessTokenNonce: text("access_token_nonce").notNull(),
  accessTokenTag: text("access_token_tag").notNull(),
  scopes: jsonb("scopes").$type<ReadonlyArray<string>>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  environmentId: text("environment_id").notNull(),
  environmentLabel: text("environment_label"),
  status: text("status", { enum: ["active", "reconnect_required"] })
    .notNull()
    .default("active"),
  connectedAt: timestamp("connected_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
  lastCheckError: text("last_check_error")
})

export const userT3codeProjectLink = pgTable(
  "user_t3code_project_link",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    t3EnvironmentId: text("t3_environment_id").notNull(),
    t3ProjectId: text("t3_project_id").notNull(),
    t3ProjectTitle: text("t3_project_title").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [primaryKey({ columns: [t.userId, t.projectId] })]
)

export const agentStart = pgTable(
  "agent_start",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientRequestId: text("client_request_id").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    ticketId: text("ticket_id").notNull(),
    provider: text("provider", { enum: AgentProvider.literals }).notNull(),
    locationId: text("location_id").notNull(),
    location: text("location").notNull(),
    threadId: text("thread_id").notNull(),
    link: text("link"),
    modelSelection: jsonb("model_selection").$type<T3CodeModelSelection>(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull()
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.clientRequestId] }),
    index("agent_start_ticket_idx").on(t.projectId, t.ticketId)
  ]
)

export type OAuthServerMetadata = Readonly<{
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  response_types_supported: ReadonlyArray<string>
  token_endpoint_auth_methods_supported?: ReadonlyArray<string>
  revocation_endpoint?: string
}>

export const userT3codeOauthState = pgTable(
  "user_t3code_oauth_state",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    stateHash: text("state_hash").notNull().unique(),
    codeVerifier: text("code_verifier").notNull(),
    mcpUrl: text("mcp_url").notNull(),
    resource: text("resource").notNull(),
    authorizationServerUrl: text("authorization_server_url").notNull(),
    authorizationServerMetadata: jsonb("authorization_server_metadata")
      .$type<OAuthServerMetadata>()
      .notNull(),
    clientId: text("client_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [index("user_t3code_oauth_state_user_idx").on(t.userId)]
)

export const userJiraIntegration = pgTable(
  "user_jira_integration",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    accessTokenNonce: text("access_token_nonce").notNull(),
    accessTokenTag: text("access_token_tag").notNull(),
    encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
    refreshTokenNonce: text("refresh_token_nonce").notNull(),
    refreshTokenTag: text("refresh_token_tag").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    grantedScopes: jsonb("granted_scopes")
      .$type<ReadonlyArray<string>>()
      .notNull(),
    status: text("status", {
      enum: ["active", "reconnect_required"]
    })
      .notNull()
      .default("active"),
    reconnectReason: text("reconnect_reason", {
      enum: ["invalid_grant", "missing_scopes"]
    }),
    connectedAt: timestamp("connected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    refreshLeaseId: uuid("refresh_lease_id"),
    refreshLeaseExpiresAt: timestamp("refresh_lease_expires_at", {
      withTimezone: true
    })
  },
  (t) => [
    index("user_jira_integration_refresh_lease_idx").on(t.refreshLeaseExpiresAt)
  ]
)

export const userJiraOauthState = pgTable(
  "user_jira_oauth_state",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    stateHash: text("state_hash").notNull().unique(),
    codeVerifier: text("code_verifier"),
    returnPath: text("return_path").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [index("user_jira_oauth_state_user_idx").on(t.userId)]
)

export const projectImport = pgTable(
  "project_import",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdBy: text("created_by").notNull(),
    status: text("status", {
      enum: [
        "uploading",
        "ready",
        "importing",
        "failed",
        "cancelled",
        "succeeded"
      ]
    }).notNull(),
    attempt: integer("attempt").notNull().default(0),
    manifest: jsonb("manifest"),
    files: jsonb("files").$type<ReadonlyArray<ProjectImportFile>>(),
    attachments:
      jsonb("attachments").$type<ReadonlyArray<ProjectImportAttachment>>(),
    configuration: jsonb("configuration").$type<ProjectImportConfiguration>(),
    destinationProjectId: uuid("destination_project_id"),
    destinationProjectSlug: text("destination_project_slug"),
    referencesScanned: boolean("references_scanned").notNull().default(false),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retainedUntil: timestamp("retained_until", { withTimezone: true })
  },
  (t) => [
    index("project_import_org_idx").on(t.organizationId, t.createdAt),
    index("project_import_retention_idx").on(t.retainedUntil),
    index("project_import_destination_idx")
      .on(t.destinationProjectId, t.updatedAt)
      .where(sql`${t.status} = 'succeeded'`)
  ]
)

export const projectImportReference = pgTable(
  "project_import_reference",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    ticketId: text("ticket_id").notNull(),
    kind: text("kind").$type<ReferenceKind>().notNull(),
    target: text("target").notNull()
  },
  (t) => [
    index("project_import_reference_ticket_idx").on(t.projectId, t.ticketId),
    index("project_import_reference_project_idx").on(t.projectId, t.id)
  ]
)

export const jiraMigration = pgTable(
  "jira_migration",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    initiatedBy: text("initiated_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sourceCloudId: text("source_cloud_id").notNull(),
    sourceSiteName: text("source_site_name").notNull(),
    sourceSiteUrl: text("source_site_url").notNull(),
    sourceProjectId: text("source_project_id").notNull(),
    sourceProjectKey: text("source_project_key").notNull(),
    sourceProjectName: text("source_project_name").notNull(),
    status: text("status", {
      enum: [
        "scanning",
        "needs_configuration",
        "ready",
        "migrating",
        "cancelling",
        "reconnect_required",
        "failed",
        "cancelled",
        "succeeded"
      ]
    })
      .notNull()
      .default("scanning"),
    phase: text("phase").notNull().default("queued_scan"),
    revision: integer("revision").notNull().default(0),
    manifestVersion: integer("manifest_version").notNull().default(1),
    stagingPrefix: text("staging_prefix").notNull(),
    configuration: jsonb("configuration").$type<JiraMigrationConfiguration>(),
    checkpoint: jsonb("checkpoint").$type<unknown>(),
    progressDone: integer("progress_done").notNull().default(0),
    progressTotal: integer("progress_total"),
    workflowExecutionId: text("workflow_execution_id"),
    workflowAttempt: integer("workflow_attempt").notNull().default(0),
    scanRevision: integer("scan_revision").notNull().default(0),
    failureSequence: integer("failure_sequence").notNull().default(0),
    retainedUntil: timestamp("retained_until", { withTimezone: true }),
    cleanupExecutionId: text("cleanup_execution_id"),
    scanAt: timestamp("scan_at", { withTimezone: true }),
    destinationProjectId: uuid("destination_project_id"),
    destinationProjectSlug: text("destination_project_slug"),
    reportPath: text("report_path"),
    failureReason: text("failure_reason"),
    failureRetryable: boolean("failure_retryable"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true })
  },
  (t) => [
    uniqueIndex("jira_migration_request_uidx").on(
      t.initiatedBy,
      t.organizationId,
      t.requestId
    ),
    index("jira_migration_initiator_idx").on(
      t.organizationId,
      t.initiatedBy,
      t.createdAt
    )
  ]
)

export const jiraIdentityClaim = pgTable(
  "jira_identity_claim",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    jiraAccountIds: text("jira_account_ids").array().notNull(),
    assigneeTicketIds: text("assignee_ticket_ids").array().notNull(),
    reporterTicketIds: text("reporter_ticket_ids").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.email] }),
    index("jira_identity_claim_email_idx").on(t.email)
  ]
)

export const projectFigmaIntegration = pgTable(
  "project_figma_integration",
  {
    projectIntegrationLinkId: uuid("project_integration_link_id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["active", "disconnected", "broken"]
    }).notNull(),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    accessTokenNonce: text("access_token_nonce").notNull(),
    accessTokenTag: text("access_token_tag").notNull(),
    handle: text("handle"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
    lastCheckError: text("last_check_error")
  },
  (t) => [
    foreignKey({
      name: "project_figma_integration_link_id_organization_id_fkey",
      columns: [t.projectIntegrationLinkId, t.organizationId],
      foreignColumns: [
        projectIntegrationLink.id,
        projectIntegrationLink.organizationId
      ]
    }).onDelete("cascade")
  ]
)

export const figmaLinkIndex = pgTable(
  "figma_link_index",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    fileKey: text("file_key").notNull(),
    nodeId: text("node_id"),
    kind: text("kind", {
      enum: ["design", "board", "slides", "proto"]
    }).notNull(),
    name: text("name"),
    fileName: text("file_name"),
    thumbnailKey: text("thumbnail_key"),
    lastModified: timestamp("last_modified", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }),
    lastCheckStatus: text("last_check_status", { enum: ["ok", "error"] }),
    lastCheckError: text("last_check_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique("figma_link_index_node_uidx")
      .on(t.projectId, t.fileKey, t.nodeId)
      .nullsNotDistinct(),
    index("figma_link_index_org_idx").on(t.organizationId)
  ]
)

export const figmaReference = pgTable(
  "figma_reference",
  {
    linkId: text("link_id")
      .notNull()
      .references(() => figmaLinkIndex.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectIndex.id, { onDelete: "cascade" }),
    ticketId: text("ticket_id").notNull(),
    devResourceId: text("dev_resource_id"),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.linkId, t.projectId, t.ticketId] }),
    index("figma_reference_ticket_idx").on(t.projectId, t.ticketId)
  ]
)

export const linkPreview = pgTable("link_preview", {
  url: text("url").primaryKey(),
  title: text("title"),
  faviconUrl: text("favicon_url"),
  faviconRendering:
    text("favicon_rendering").$type<LinkPreview["faviconRendering"]>(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull()
})

export const relations = defineRelations(
  {
    ...authSchema,
    userFigmaIntegration,
    userJiraIntegration,
    userJiraOauthState,
    jiraMigration,
    projectFigmaIntegration,
    figmaLinkIndex,
    figmaReference,
    projectIndex,
    projectRole,
    projectMember,
    projectInviteGrant,
    projectTag,
    projectStatus,
    projectGitAutomation,
    organizationIntegration,
    organizationGithubApp,
    organizationGithubIntegration,
    organizationGithubIntegrationProject,
    organizationS3Integration,
    organizationEmail,
    githubAppInstallSession,
    projectIntegrationLink,
    projectGithubRepository,
    userEverhourIntegration,
    userSettings,
    projectEverhourIntegration,
    everhourSectionLink,
    everhourWorkTypeTaskLink,
    everhourActiveTimer,
    everhourTimeAttribution,
    ticketIndex,
    ticketBranch,
    ticketRelationIndex,
    commentIndex,
    ticketActivity,
    ticketActivityOutbox,
    attachmentIndex,
    attachmentReference
  },
  (r) => ({
    projectIndex: {
      organization: r.one.organization({
        optional: false,
        from: [r.projectIndex.organizationId],
        to: [r.organization.id]
      }),
      members: r.many.projectMember(),
      inviteGrants: r.many.projectInviteGrant(),
      tags: r.many.projectTag(),
      statuses: r.many.projectStatus(),
      integrationLinks: r.many.projectIntegrationLink()
    },
    jiraMigration: {
      organization: r.one.organization({
        optional: false,
        from: [r.jiraMigration.organizationId],
        to: [r.organization.id]
      }),
      initiator: r.one.user({
        optional: false,
        from: [r.jiraMigration.initiatedBy],
        to: [r.user.id]
      })
    },
    projectMember: {
      project: r.one.projectIndex({
        optional: false,
        from: [r.projectMember.projectId],
        to: [r.projectIndex.id]
      }),
      user: r.one.user({
        optional: false,
        from: [r.projectMember.userId],
        to: [r.user.id]
      }),
      role: r.one.projectRole({
        optional: false,
        from: [r.projectMember.roleId],
        to: [r.projectRole.id]
      })
    },
    projectInviteGrant: {
      invitation: r.one.invitation({
        optional: false,
        from: [r.projectInviteGrant.invitationId],
        to: [r.invitation.id]
      }),
      project: r.one.projectIndex({
        optional: false,
        from: [r.projectInviteGrant.projectId],
        to: [r.projectIndex.id]
      })
    },
    projectTag: {
      project: r.one.projectIndex({
        optional: false,
        from: [r.projectTag.projectId],
        to: [r.projectIndex.id]
      }),
      createdByUser: r.one.user({
        optional: false,
        from: [r.projectTag.createdBy],
        to: [r.user.id]
      })
    },
    projectStatus: {
      project: r.one.projectIndex({
        optional: false,
        from: [r.projectStatus.projectId],
        to: [r.projectIndex.id]
      }),
      createdByUser: r.one.user({
        optional: false,
        from: [r.projectStatus.createdBy],
        to: [r.user.id]
      })
    },
    organizationIntegration: {
      organization: r.one.organization({
        optional: false,
        from: [r.organizationIntegration.organizationId],
        to: [r.organization.id]
      }),
      github: r.one.organizationGithubIntegration(),
      projectLinks: r.many.projectIntegrationLink()
    },
    githubAppInstallSession: {
      organization: r.one.organization({
        optional: false,
        from: [r.githubAppInstallSession.organizationId],
        to: [r.organization.id]
      }),
      user: r.one.user({
        optional: false,
        from: [r.githubAppInstallSession.userId],
        to: [r.user.id]
      }),
      returnProject: r.one.projectIndex({
        from: [
          r.githubAppInstallSession.returnProjectId,
          r.githubAppInstallSession.returnProjectOrgId
        ],
        to: [r.projectIndex.id, r.projectIndex.organizationId]
      })
    },
    organizationGithubIntegration: {
      integration: r.one.organizationIntegration({
        optional: false,
        from: [r.organizationGithubIntegration.organizationIntegrationId],
        to: [r.organizationIntegration.id]
      })
    },
    projectIntegrationLink: {
      project: r.one.projectIndex({
        optional: false,
        from: [r.projectIntegrationLink.projectId],
        to: [r.projectIndex.id]
      }),
      organization: r.one.organization({
        optional: false,
        from: [r.projectIntegrationLink.organizationId],
        to: [r.organization.id]
      }),
      organizationIntegration: r.one.organizationIntegration({
        optional: false,
        from: [r.projectIntegrationLink.organizationIntegrationId],
        to: [r.organizationIntegration.id]
      }),
      githubRepository: r.one.projectGithubRepository(),
      everhourIntegration: r.one.projectEverhourIntegration()
    },
    projectGithubRepository: {
      projectLink: r.one.projectIntegrationLink({
        optional: false,
        from: [r.projectGithubRepository.projectIntegrationLinkId],
        to: [r.projectIntegrationLink.id]
      })
    },
    userEverhourIntegration: {
      user: r.one.user({
        optional: false,
        from: [r.userEverhourIntegration.userId],
        to: [r.user.id]
      })
    },
    userSettings: {
      user: r.one.user({
        optional: false,
        from: [r.userSettings.userId],
        to: [r.user.id]
      })
    },
    userJiraIntegration: {
      user: r.one.user({
        optional: false,
        from: [r.userJiraIntegration.userId],
        to: [r.user.id]
      })
    },
    userJiraOauthState: {
      user: r.one.user({
        optional: false,
        from: [r.userJiraOauthState.userId],
        to: [r.user.id]
      })
    },
    projectEverhourIntegration: {
      projectLink: r.one.projectIntegrationLink({
        optional: false,
        from: [r.projectEverhourIntegration.projectIntegrationLinkId],
        to: [r.projectIntegrationLink.id]
      })
    },
    commentIndex: {
      author: r.one.user({
        optional: true,
        from: [r.commentIndex.authorId],
        to: [r.user.id]
      })
    },
    user: {
      sessions: r.many.session(),
      accounts: r.many.account(),
      members: r.many.member(),
      invitations: r.many.invitation(),
      oauthClients: r.many.oauthClient(),
      oauthAccessTokens: r.many.oauthAccessToken(),
      oauthConsents: r.many.oauthConsent(),
      jiraIntegration: r.one.userJiraIntegration(),
      jiraOauthStates: r.many.userJiraOauthState()
    },
    session: {
      user: r.one.user({
        optional: false,
        from: [r.session.userId],
        to: [r.user.id]
      })
    },
    account: {
      user: r.one.user({
        optional: false,
        from: [r.account.userId],
        to: [r.user.id]
      })
    },
    organization: {
      members: r.many.member(),
      invitations: r.many.invitation()
    },
    member: {
      organization: r.one.organization({
        optional: false,
        from: [r.member.organizationId],
        to: [r.organization.id]
      }),
      user: r.one.user({
        optional: false,
        from: [r.member.userId],
        to: [r.user.id]
      })
    },
    invitation: {
      organization: r.one.organization({
        optional: false,
        from: [r.invitation.organizationId],
        to: [r.organization.id]
      }),
      user: r.one.user({
        optional: false,
        from: [r.invitation.inviterId],
        to: [r.user.id]
      })
    },
    oauthClient: {
      user: r.one.user({
        from: [r.oauthClient.userId],
        to: [r.user.id]
      }),
      oauthAccessTokens: r.many.oauthAccessToken(),
      oauthConsents: r.many.oauthConsent()
    },
    oauthAccessToken: {
      oauthClient: r.one.oauthClient({
        optional: false,
        from: [r.oauthAccessToken.clientId],
        to: [r.oauthClient.clientId]
      }),
      user: r.one.user({
        from: [r.oauthAccessToken.userId],
        to: [r.user.id]
      })
    },
    oauthConsent: {
      oauthClient: r.one.oauthClient({
        optional: false,
        from: [r.oauthConsent.clientId],
        to: [r.oauthClient.clientId]
      }),
      user: r.one.user({
        from: [r.oauthConsent.userId],
        to: [r.user.id]
      })
    }
  })
)
