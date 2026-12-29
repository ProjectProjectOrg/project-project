import * as Access from "@pp/server-core/access/Access"
import * as TicketActivityFeed from "@pp/server-core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/server-core/activity/TicketDescriptionHistory"
import * as AttachmentUploads from "@pp/server-core/attachments/AttachmentUploads"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as Comments from "@pp/server-core/comments/Comments"
import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import * as ProjectGitAutomation from "@pp/server-core/git/ProjectGitAutomation"
import * as TicketBranches from "@pp/server-core/git/TicketBranches"
import * as TicketGitSync from "@pp/server-core/git/TicketGitSync"
import * as GroupDocs from "@pp/server-core/groups/GroupDocs"
import * as Groups from "@pp/server-core/groups/Groups"
import * as Inbox from "@pp/server-core/inbox/Inbox"
import * as Library from "@pp/server-core/library/Library"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/server-core/projects/ProjectMembers"
import * as Projects from "@pp/server-core/projects/Projects"
import * as ProjectStatuses from "@pp/server-core/projects/ProjectStatuses"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as TicketSubscriptions from "@pp/server-core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/server-core/tags/Tags"
import * as TicketCommands from "@pp/server-core/tickets/TicketCommands"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketIndex from "@pp/server-core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/server-core/tickets/TicketIndexMaintenance"
import * as TicketMoves from "@pp/server-core/tickets/TicketMoves"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"

export const toolDependencies = [
  Access.Access,
  TicketActivityFeed.TicketActivityFeed,
  TicketDescriptionHistory.TicketDescriptionHistory,
  AttachmentUploads.AttachmentUploads,
  BetterAuth.BetterAuth,
  Comments.Comments,
  Docs.Docs,
  DocRooms.DocRooms,
  TicketSubscriptions.TicketSubscriptions,
  GroupDocs.GroupDocs,
  Groups.Groups,
  Inbox.Inbox,
  Library.Library,
  OrgStorage.OrgStorage,
  ProjectDocs.ProjectDocs,
  ProjectGitAutomation.ProjectGitAutomation,
  ProjectMembers.ProjectMembers,
  ProjectStatuses.ProjectStatuses,
  Projects.Projects,
  Tags.Tags,
  TicketDocs.TicketDocs,
  TicketBranches.TicketBranches,
  TicketGitSync.TicketGitSync,
  TicketIndex.TicketIndex,
  TicketIndexMaintenance.TicketIndexMaintenance,
  TicketQueries.TicketQueries,
  TicketCommands.TicketCommands,
  TicketMoves.TicketMoves
] as const

export type ToolServices = (typeof toolDependencies)[number]["Identifier"]
