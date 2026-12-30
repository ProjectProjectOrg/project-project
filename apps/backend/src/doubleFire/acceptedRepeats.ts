export const acceptedCrashes = {
  "github callback": "GitHub refuses the replayed one-time code",
  "github manifest": "GitHub refuses the replayed one-time code"
} satisfies Readonly<Record<string, string>>

export const acceptedRepeats = {
  "tickets.create":
    "a second click is a second item, and either can be deleted",
  "tickets.quickCreate":
    "a second click is a second item, and either can be deleted",
  "tickets.split": "a second click is a second item, and either can be deleted",
  "ticketComments.create":
    "a second click is a second item, and either can be deleted",
  "docs.orgCreate":
    "a second click is a second item, and either can be deleted",
  "groups.create": "a second click is a second item, and either can be deleted",
  "views.create": "a second click is a second item, and either can be deleted",
  "projectImports.upload":
    "a second click is a second item, and either can be deleted",
  "feedback.submit":
    "a second click is a second item, and either can be deleted",
  "feedback.upload":
    "a second click is a second item, and either can be deleted",
  "tool create_ticket": "an agent call is an explicit request",
  "tool create_comment": "an agent call is an explicit request",
  "tool create_doc": "an agent call is an explicit request",
  "tool create_sprint": "an agent call is an explicit request",
  "mcp create_ticket": "an agent call is an explicit request",
  "tool update_ticket": "an agent call is an explicit request",
  "tool update_doc": "an agent call is an explicit request",
  "everhour.logTime": "the form blocks while it saves",
  "attachments.prepare": "an unused upload slot is reaped",
  "attachments.prepareForDoc": "an unused upload slot is reaped",
  "tool prepare_ticket_attachment": "an unused upload slot is reaped",
  "orgEmail.test": "a second test message",
  "slack.testProject": "a second test message",
  "auth sign-in magic link": "an unused sign-in or install attempt expires",
  "oauthApplications.consent": "an unused sign-in or install attempt expires",
  "projects.startGithubInstall": "an unused sign-in or install attempt expires",
  "projects.startGithubAppManifest":
    "an unused sign-in or install attempt expires",
  "figma oauth start": "an unused sign-in or install attempt expires",
  "jira oauth start": "an unused sign-in or install attempt expires",
  "slack oauth start": "an unused sign-in or install attempt expires",
  "t3code.connect": "an unused sign-in or install attempt expires",
  "github callback":
    "the connection succeeds, the replay lands on an error page",
  "github manifest":
    "the connection succeeds, the replay lands on an error page",
  "figma oauth callback":
    "the connection succeeds, the replay lands on an error page",
  "slack oauth callback":
    "the connection succeeds, the replay lands on an error page",
  "jira oauth callback":
    "the connection succeeds, the replay lands on an error page",
  "t3code oauth callback":
    "the connection succeeds, the replay lands on an error page",
  "everhour.connectProject": "the same Everhour update is sent again",
  "everhour.syncProject": "the same Everhour update is sent again",
  "everhour.disconnectProject": "the same Everhour update is sent again",
  "everhour.stopTimer": "the same Everhour update is sent again",
  "storage.connect": "the replaced connection is kept as disconnected",
  "job ticket rank backfill":
    "it runs once at boot, and two only reorder tickets that had no rank"
} satisfies Readonly<Record<string, string>>
