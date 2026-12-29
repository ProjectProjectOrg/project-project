import * as Access from "@pp/core/access/Access"
import * as TicketActivityFeed from "@pp/core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/core/activity/TicketDescriptionHistory"
import * as AttachmentUploads from "@pp/core/attachments/AttachmentUploads"
import * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as Comments from "@pp/core/comments/Comments"
import * as Docs from "@pp/core/docs/Docs"
import * as DocRooms from "@pp/core/docs/rooms/DocRooms"
import * as ProjectGitAutomation from "@pp/core/git/ProjectGitAutomation"
import * as TicketBranches from "@pp/core/git/TicketBranches"
import * as TicketGitSync from "@pp/core/git/TicketGitSync"
import * as GroupDocs from "@pp/core/groups/GroupDocs"
import * as Groups from "@pp/core/groups/Groups"
import * as Inbox from "@pp/core/inbox/Inbox"
import * as Library from "@pp/core/library/Library"
import * as ProjectDocs from "@pp/core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/core/projects/ProjectMembers"
import * as Projects from "@pp/core/projects/Projects"
import * as ProjectStatuses from "@pp/core/projects/ProjectStatuses"
import * as OrgStorage from "@pp/core/storage/OrgStorage"
import * as TicketSubscriptions from "@pp/core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/core/tags/Tags"
import * as TicketCommands from "@pp/core/tickets/TicketCommands"
import * as TicketDocs from "@pp/core/tickets/TicketDocs"
import * as TicketIndex from "@pp/core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/core/tickets/TicketIndexMaintenance"
import * as TicketMoves from "@pp/core/tickets/TicketMoves"
import * as TicketQueries from "@pp/core/tickets/TicketQueries"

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
