const accounts = "instance/InstanceUsers.ts"
const jiraMemberClaims = "backend/jira/identityClaims.ts"
const indexRebuild = "tickets/TicketIndexMaintenance.ts"
const importedProject = "projects/hiddenProject.ts"
const typeMigration = "library/LibraryMigration.ts"

const everyIntegration = [
  "figma/",
  "github/",
  "storage/OrgStorage.ts",
  "integration-everhour/",
  "integration-github/",
  "integration-slack/"
]

export const tableOwners = {
  account: ["backend/auth/", accounts],
  agentStart: ["backend/agents/"],
  attachmentIndex: [
    "attachments/",
    "projects/ProjectImports.ts",
    importedProject
  ],
  attachmentReference: [
    "attachments/",
    "projects/ProjectImports.ts",
    importedProject
  ],
  commentIndex: [
    "comments/",
    indexRebuild,
    "tickets/TicketRewrites.ts",
    importedProject
  ],
  docIndex: ["docs/"],
  docRoom: ["docs/"],
  docRoomRecord: ["docs/"],
  everhourActiveTimer: ["integration-everhour/"],
  everhourSectionLink: ["integration-everhour/"],
  everhourTimeAttribution: ["integration-everhour/"],
  everhourWorkTypeTaskLink: ["integration-everhour/"],
  feedbackAttachment: ["feedback/"],
  feedbackOutbox: ["feedback/"],
  feedbackReceipt: ["feedback/"],
  figmaLinkIndex: ["figma/"],
  figmaReference: ["figma/"],
  githubAppInstallSession: ["integration-github/"],
  githubInstallationBudget: ["integration-github/"],
  githubProjectSync: ["git/"],
  githubPullRequest: ["github/"],
  githubPullRequestReconciliation: ["github/"],
  githubTicketSync: ["git/"],
  inboxEntry: ["inbox/"],
  invitation: ["projects/"],
  jiraIdentityClaim: ["backend/jira/"],
  jiraMigration: ["integration-jira/", "backend/jira/PublicationLive.ts"],
  linkPreview: ["linkPreviews/"],
  member: ["backend/auth/"],
  oauthAccessToken: ["oauth/", accounts],
  oauthConsent: ["oauth/", accounts],
  oauthRefreshToken: ["oauth/", accounts],
  organization: ["organizations/"],
  organizationEmail: ["email/"],
  organizationGithubApp: ["integration-github/"],
  organizationGithubIntegration: ["integration-github/"],
  organizationGithubIntegrationProject: ["integration-github/"],
  organizationIntegration: everyIntegration,
  organizationS3Integration: ["storage/"],
  organizationSlackIntegration: ["integration-slack/"],
  projectEverhourIntegration: ["integration-everhour/"],
  projectFigmaIntegration: ["figma/"],
  projectGitAutomation: ["git/", "projects/Projects.ts", importedProject],
  projectGithubRepository: ["github/", "integration-github/"],
  projectImport: ["projects/"],
  projectImportReference: ["projects/"],
  projectIndex: [
    "projects/",
    "git/ProjectGitAutomation.ts",
    "tickets/TicketIndex.ts",
    indexRebuild,
    typeMigration,
    "backend/jira/PublicationLive.ts"
  ],
  projectIntegrationEvent: [
    "activity/",
    "integration-everhour/Events.ts",
    "integration-slack/Events.ts"
  ],
  projectIntegrationLink: everyIntegration,
  projectInviteGrant: ["projects/", "backend/auth/config.ts"],
  projectKey: ["projects/", "tickets/TicketIndex.ts"],
  projectMember: ["projects/", "backend/auth/config.ts", jiraMemberClaims],
  projectSlackIntegration: ["integration-slack/"],
  projectStatus: ["projects/"],
  projectTag: ["tags/", importedProject],
  session: ["backend/auth/", accounts],
  sidebarPin: ["pins/"],
  slackNotification: ["integration-slack/"],
  slackOauthState: ["integration-slack/"],
  ticketActivity: ["activity/", importedProject],
  ticketActivityOutbox: ["activity/"],
  ticketBranch: ["tickets/"],
  ticketIndex: [
    "tickets/",
    "git/TicketBranchIndex.ts",
    typeMigration,
    importedProject
  ],
  ticketRelationIndex: ["tickets/"],
  ticketSubscription: ["subscriptions/"],
  user: ["backend/auth/", "bots/Bots.ts", accounts],
  userEverhourIntegration: ["integration-everhour/"],
  userFigmaIntegration: ["figma/"],
  userFigmaOauthState: ["figma/"],
  userJiraIntegration: ["integration-jira/"],
  userJiraOauthState: ["integration-jira/"],
  userSettings: [
    "backend/auth/",
    "integration-t3code/LaunchSettings.ts",
    accounts
  ],
  userSlackIntegration: ["integration-slack/"],
  userT3codeIntegration: ["integration-t3code/"],
  userT3codeOauthState: ["integration-t3code/"],
  userT3codeProjectLink: ["integration-t3code/"]
}
