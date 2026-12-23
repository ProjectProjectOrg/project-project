import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem"
import * as BunPath from "@effect/platform-bun/BunPath"
import { DbLive, PgLive } from "@pp/db"
import { EverhourServicesLive } from "@pp/integration-everhour/Services"
import * as GitHubProjectStateCache from "@pp/integration-github/projectStateCache"
import * as GitHubRequest from "@pp/integration-github/request"
import * as JiraCleanupWorkflow from "@pp/integration-jira/CleanupWorkflow"
import * as Client from "@pp/integration-jira/Client"
import * as Credentials from "@pp/integration-jira/Credentials"
import * as MigrationArtifacts from "@pp/integration-jira/MigrationArtifacts"
import * as MigrationProjection from "@pp/integration-jira/MigrationProjection"
import * as Migrations from "@pp/integration-jira/Migrations"
import * as OAuthConfig from "@pp/integration-jira/OAuthConfig"
import { JiraMigrationRetentionLive } from "@pp/integration-jira/Retention"
import * as TokenEndpoint from "@pp/integration-jira/TokenEndpoint"
import * as Transport from "@pp/integration-jira/Transport"
import { SlackServicesLive } from "@pp/integration-slack/Services"
import { T3CodeServicesLive } from "@pp/integration-t3code/Services"
import * as Access from "@pp/server-core/access/Access"
import * as TicketActivity from "@pp/server-core/activity/TicketActivity"
import * as TicketActivityFeed from "@pp/server-core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/server-core/activity/TicketDescriptionHistory"
import * as Attachments from "@pp/server-core/attachments/Attachments"
import * as AttachmentUploads from "@pp/server-core/attachments/AttachmentUploads"
import * as Bots from "@pp/server-core/bots/Bots"
import * as Comments from "@pp/server-core/comments/Comments"
import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import { OrgEmail } from "@pp/server-core/email/OrgEmail"
import { Smtp } from "@pp/server-core/email/Smtp"
import { FeedbackAttachments } from "@pp/server-core/feedback/FeedbackAttachments"
import * as FeedbackConfig from "@pp/server-core/feedback/FeedbackConfig"
import {
  FeedbackDelivery,
  FeedbackDeliveryWorkflowLive
} from "@pp/server-core/feedback/FeedbackDelivery"
import * as FeedbackIntake from "@pp/server-core/feedback/FeedbackIntake"
import * as Figma from "@pp/server-core/figma/Figma"
import * as FigmaIntegrations from "@pp/server-core/figma/FigmaIntegrations"
import * as FigmaLinks from "@pp/server-core/figma/FigmaLinks"
import * as GitSyncSchedule from "@pp/server-core/git/GitSyncSchedule"
import * as GitTicketSchedule from "@pp/server-core/git/GitTicketSchedule"
import * as ProjectGitAutomation from "@pp/server-core/git/ProjectGitAutomation"
import * as TicketBranchIndex from "@pp/server-core/git/TicketBranchIndex"
import * as GitHubTicketEvents from "@pp/server-core/github/GitHubTicketEvents"
import * as InstallationLimits from "@pp/server-core/github/InstallationLimits"
import * as PullRequestSnapshots from "@pp/server-core/github/PullRequestSnapshots"
import * as GroupDocs from "@pp/server-core/groups/GroupDocs"
import * as Groups from "@pp/server-core/groups/Groups"
import * as Inbox from "@pp/server-core/inbox/Inbox"
import * as InstanceAdmins from "@pp/server-core/instance/InstanceAdmins"
import * as InstanceUsers from "@pp/server-core/instance/InstanceUsers"
import * as Library from "@pp/server-core/library/Library"
import * as LibraryDocs from "@pp/server-core/library/LibraryDocs"
import * as LibraryMigration from "@pp/server-core/library/LibraryMigration"
import * as LinkPreviews from "@pp/server-core/linkPreviews/LinkPreviews"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import * as Markdown from "@pp/server-core/markdown/Markdown"
import * as OAuthApplications from "@pp/server-core/oauth/OAuthApplications"
import * as Org from "@pp/server-core/organizations/Org"
import * as SidebarPins from "@pp/server-core/pins/SidebarPins"
import * as BannerPlaceholders from "@pp/server-core/projects/BannerPlaceholders"
import { FinishedStatuses } from "@pp/server-core/projects/FinishedStatuses"
import * as ProjectServices from "@pp/server-core/projects/layer"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as ProjectExport from "@pp/server-core/projects/ProjectExport"
import * as ProjectImports from "@pp/server-core/projects/ProjectImports"
import * as ProjectReferences from "@pp/server-core/projects/ProjectReferences"
import * as ProjectStatuses from "@pp/server-core/projects/ProjectStatuses"
import * as SystemProjects from "@pp/server-core/projects/SystemProjects"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as S3Storage from "@pp/server-core/storage/S3Storage"
import * as SecretCrypto from "@pp/server-core/storage/SecretCrypto"
import * as TicketSubscriptions from "@pp/server-core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/server-core/tags/Tags"
import * as TicketServices from "@pp/server-core/tickets/layer"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketDocumentLock from "@pp/server-core/tickets/ticketDocumentLock"
import * as TicketIndex from "@pp/server-core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/server-core/tickets/TicketIndexMaintenance"
import * as TicketIndexRepairs from "@pp/server-core/tickets/TicketIndexRepairs"
import * as TicketRewrites from "@pp/server-core/tickets/TicketRewrites"
import * as Users from "@pp/server-core/users/Users"
import * as Views from "@pp/server-core/views/Views"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"

import {
  InstanceAdminAccessLive,
  OrgAccessLive,
  ProjectAccessLive
} from "./access/AccessMiddleware"
import * as AgentStarts from "./agents/AgentStarts"
import { AuthenticationLive } from "./auth/Authentication"
import { BetterAuthLive } from "./auth/BetterAuth"
import { AuthInstanceLive } from "./auth/config"
import { DocRoomEditorLive } from "./docs/DocRoomEditor"
import { EverhourHostLive } from "./everhour/HostLive"
import { FeedbackIntakeGuardLive } from "./feedback/FeedbackIntakeGuard"
import { GitHubLive } from "./github/GitHubLive"
import { RequestValidationLive } from "./http/RequestValidation"
import { JiraDestinationQueriesLive } from "./jira/DestinationQueriesLive"
import { JiraHostLive } from "./jira/HostLive"
import { JiraWorkflowsLive } from "./jira/WorkflowRuntime"
import { SlackHostLive } from "./slack/HostLive"
import { T3CodeHostLive } from "./t3code/HostLive"
import * as T3CodeProjectIcons from "./t3code/ProjectIcons"
import * as TicketEvents from "./tickets/TicketEvents"

const SlackLive = SlackServicesLive.pipe(
  Layer.provideMerge(SlackHostLive),
  Layer.provideMerge(Access.layer),
  Layer.provideMerge(Users.layer)
)

const FeedbackLive = FeedbackDeliveryWorkflowLive.pipe(
  Layer.provideMerge(FeedbackDelivery.layer),
  Layer.provideMerge(FeedbackAttachments.layer),
  Layer.provideMerge(Bots.layer),
  Layer.provideMerge(FeedbackConfig.layer)
)

const T3CodeLive = T3CodeServicesLive.pipe(
  Layer.provideMerge(T3CodeHostLive.pipe(Layer.provide(SecretCrypto.layer)))
)

const EverhourIntegrationLive = EverhourServicesLive.pipe(
  Layer.provideMerge(EverhourHostLive),
  Layer.provideMerge(Access.layer)
)

const makeJiraServicesLive = <TE, TR, EE, ER, CE, CR>(
  transport: Layer.Layer<Transport.JiraTransport, TE, TR>,
  tokenEndpoint: Layer.Layer<TokenEndpoint.JiraTokenEndpoint, EE, ER>,
  oauthConfig: Layer.Layer<OAuthConfig.JiraOAuthConfig, CE, CR>
) =>
  Client.layer.pipe(
    Layer.provideMerge(transport),
    Layer.provideMerge(
      Credentials.layer.pipe(
        Layer.provideMerge(tokenEndpoint.pipe(Layer.provideMerge(oauthConfig))),
        Layer.provideMerge(JiraHostLive.pipe(Layer.provide(SecretCrypto.layer)))
      )
    )
  )

const JiraDurableServicesLive = Layer.unwrap(
  Effect.gen(function* () {
    const cleanup = yield* JiraCleanupWorkflow.makeJiraCleanupCommands
    const projection = yield* MigrationProjection.JiraMigrationProjection
    const artifacts = yield* MigrationArtifacts.JiraMigrationArtifacts
    return Layer.mergeAll(
      Migrations.layer(
        cleanup,
        {
          unresolvedFailedAttachments: projection.unresolvedFailedAttachments
        },
        artifacts
      ).pipe(Layer.provide(JiraDestinationQueriesLive)),
      JiraMigrationRetentionLive(cleanup)
    )
  })
)

export const BackendInfrastructureLive = Layer.mergeAll(
  KeyedLock.layer,
  GitHubProjectStateCache.layer,
  GitHubRequest.layer,
  TicketDocumentLock.layer,
  BetterAuthLive.pipe(Layer.provideMerge(AuthInstanceLive)),
  DbLive.pipe(Layer.provideMerge(PgLive)),
  FetchHttpClient.layer,
  BunFileSystem.layer,
  BunPath.layer,
  BunCrypto.layer
)

export const makeBackendServicesLive = <TE, TR, EE, ER, CE, CR>(
  transport: Layer.Layer<Transport.JiraTransport, TE, TR>,
  tokenEndpoint: Layer.Layer<TokenEndpoint.JiraTokenEndpoint, EE, ER>,
  oauthConfig: Layer.Layer<OAuthConfig.JiraOAuthConfig, CE, CR>
) =>
  Layer.mergeAll(
    Tags.layer,
    ProjectReferences.layer,
    InstanceUsers.layer.pipe(Layer.provideMerge(InstanceAdmins.layer))
  )
    .pipe(
      Layer.provideMerge(AgentStarts.assigneesLayer),
      Layer.provideMerge(AgentStarts.layer),
      Layer.provideMerge(T3CodeProjectIcons.layer),
      Layer.provideMerge(FeedbackIntake.layer),
      Layer.provideMerge(SystemProjects.layer),
      Layer.provideMerge(ProjectStatuses.layer),
      Layer.provideMerge(TicketServices.layer),
      Layer.provideMerge(
        Layer.mergeAll(TicketActivityFeed.layer, TicketDescriptionHistory.layer)
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          TicketSubscriptions.layer,
          Inbox.layer,
          SidebarPins.layer
        )
      ),
      Layer.provideMerge(Layer.mergeAll(Library.layer, Views.layer)),
      Layer.provideMerge(LibraryMigration.layer),
      Layer.provideMerge(AttachmentUploads.layer),
      Layer.provideMerge(LinkPreviews.layer),
      Layer.provideMerge(Comments.layer),
      Layer.provideMerge(Groups.layer),
      Layer.provideMerge(ProjectServices.layer),
      Layer.provideMerge(ProjectExport.layer),
      Layer.provideMerge(
        ProjectImports.ProjectImportWorkflowLive.pipe(
          Layer.provideMerge(ProjectImports.layer),
          Layer.provideMerge(
            DocRooms.layer.pipe(Layer.provide(DocRoomEditorLive))
          ),
          Layer.provideMerge(Docs.layer)
        )
      )
    )
    .pipe(
      Layer.provideMerge(Org.layer),
      Layer.provideMerge(GitHubLive),
      Layer.provideMerge(GitHubTicketEvents.layer),
      Layer.provideMerge(ProjectGitAutomation.layer),
      Layer.provideMerge(T3CodeLive)
    )
    .pipe(
      Layer.provideMerge(EverhourIntegrationLive),
      Layer.provideMerge(BannerPlaceholders.layer),
      Layer.provideMerge(Users.layer),
      Layer.provideMerge(
        TicketRewrites.layer.pipe(
          Layer.provideMerge(TicketIndexMaintenance.layer)
        )
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          TicketBranchIndex.layer,
          PullRequestSnapshots.layer,
          GitSyncSchedule.layer,
          GitTicketSchedule.layer,
          InstallationLimits.layer
        )
      ),
      Layer.provideMerge(SlackLive),
      Layer.provideMerge(FeedbackLive),
      Layer.provideMerge(JiraDurableServicesLive),
      Layer.provideMerge(JiraWorkflowsLive),
      Layer.provideMerge(ProjectDocs.layer),
      Layer.provideMerge(
        TicketDocs.layer.pipe(
          Layer.provideMerge(
            Layer.mergeAll(Attachments.layer, FigmaLinks.layer)
          ),
          Layer.provideMerge(
            FigmaIntegrations.layer.pipe(Layer.provideMerge(Figma.layer))
          ),
          Layer.provideMerge(Access.layer),
          Layer.provideMerge(TicketIndex.layer),
          Layer.provideMerge(TicketIndexRepairs.layer)
        )
      ),
      Layer.provideMerge(FinishedStatuses.layer),
      Layer.provideMerge(GroupDocs.layer),
      Layer.provideMerge(TicketActivity.layer),
      Layer.provideMerge(LibraryDocs.layer),
      Layer.provideMerge(Markdown.layer),
      Layer.provideMerge(OAuthApplications.layer),
      Layer.provideMerge(SecretCrypto.layer),
      Layer.provideMerge(
        makeJiraServicesLive(transport, tokenEndpoint, oauthConfig)
      )
    )
    .pipe(
      Layer.provideMerge(S3Storage.layer),
      Layer.provideMerge(
        OrgEmail.layer.pipe(
          Layer.provide(Smtp.layer),
          Layer.provide(SecretCrypto.layer)
        )
      ),
      Layer.provideMerge(
        OrgStorage.layer.pipe(
          Layer.provideMerge(S3Storage.layer),
          Layer.provideMerge(SecretCrypto.layer)
        )
      )
    )

export const BackendServicesLive = makeBackendServicesLive(
  Transport.layer,
  TokenEndpoint.layer,
  OAuthConfig.layer
)

export const makeBackendHttpServicesLive = <TE, TR, EE, ER, CE, CR>(
  transport: Layer.Layer<Transport.JiraTransport, TE, TR>,
  tokenEndpoint: Layer.Layer<TokenEndpoint.JiraTokenEndpoint, EE, ER>,
  oauthConfig: Layer.Layer<OAuthConfig.JiraOAuthConfig, CE, CR>
) =>
  Layer.mergeAll(
    AuthenticationLive,
    TicketEvents.layer,
    InstanceAdminAccessLive,
    OrgAccessLive,
    ProjectAccessLive,
    RequestValidationLive,
    FeedbackIntakeGuardLive
  ).pipe(
    Layer.provideMerge(
      makeBackendServicesLive(transport, tokenEndpoint, oauthConfig)
    )
  )

export const BackendHttpServicesLive = makeBackendHttpServicesLive(
  Transport.layer,
  TokenEndpoint.layer,
  OAuthConfig.layer
)

export const BackendRuntimeLive = BackendServicesLive.pipe(
  Layer.provide(BackendInfrastructureLive)
)

export { JiraWorkflowsLive } from "./jira/WorkflowRuntime"
export { WorkflowEngineLive } from "./workflows/WorkflowEngine"
