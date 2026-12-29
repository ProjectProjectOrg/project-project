import type { ComponentProps, ComponentType } from "react"

import { SendFeedbackPage } from "@/features/feedback/components/SendFeedbackPage"
import {
  GithubRegisterAppCommand,
  GithubInstallAppCommand
} from "@/features/github/components/GithubSetupCommands"
import { TicketBranchCommand } from "@/features/github/components/TicketBranchCommand"
import { TicketBranchPickCommand } from "@/features/github/components/TicketBranchPickCommand"
import { SwitchOrgCommands } from "@/features/organizations/components/SwitchOrgCommands"
import { EditorPreferenceCommands } from "@/features/profile/components/EditorPreferenceCommands"
import {
  CreateProjectPage,
  SwitchProjectPage
} from "@/features/projects/components/ProjectCommandPages"
import { CreateSprintPage } from "@/features/sprints/components/CreateSprintPage"
import { EditSprintPage } from "@/features/sprints/components/EditSprintPage"
import { SprintAddTicketsPage } from "@/features/sprints/components/SprintAddTicketsPage"
import {
  SprintCompletePage,
  SprintDeletePage,
  SprintLengthPage,
  SprintRenamePage,
  SprintSchedulePage,
  type SprintPageProps
} from "@/features/sprints/components/SprintCommandPages"
import { SprintPlanPage } from "@/features/sprints/components/SprintPlanPage"
import { TicketAssigneeCommands } from "@/features/tickets/components/command-pages/TicketAssigneeCommands"
import {
  TicketArchivePage,
  TicketDeletePage,
  TicketDuePage,
  TicketEstimatePage,
  TicketFlagPage,
  TicketParentPage,
  TicketTagsPage,
  TicketTypePage,
  type TicketPageProps
} from "@/features/tickets/components/command-pages/TicketFieldCommands"
import { TicketMovePage } from "@/features/tickets/components/command-pages/TicketMoveCommands"
import { TicketPriorityCommands } from "@/features/tickets/components/command-pages/TicketPriorityCommands"
import {
  TicketCreateRelatedPage,
  TicketRemoveRelationPage
} from "@/features/tickets/components/command-pages/TicketRelationCommands"
import { TicketSprintCommands } from "@/features/tickets/components/command-pages/TicketSprintCommands"
import { TicketStatusCommands } from "@/features/tickets/components/command-pages/TicketStatusCommands"
import { TicketSubTicketPage } from "@/features/tickets/components/command-pages/TicketSubTicketPage"
import {
  ViewFilterDimensionPage,
  ViewFilterPage
} from "@/features/tickets/components/command-pages/ViewFilterCommands"
import { CreateTicketPage } from "@/features/tickets/components/create-ticket/CreateTicketPage"
import { MarkDuplicatePage } from "@/features/tickets/components/MarkDuplicatePage"
import { MarkAsCommands } from "@/features/tickets/components/ticket-marks/MarkAsCommands"
import { MarkTicketCommand } from "@/features/tickets/components/ticket-marks/MarkTicketCommand"
import type { MarkPickKind } from "@/features/tickets/lib/relationGroups"
import { SaveViewPage } from "@/features/views/components/SaveViewPage"
import { deferredComponent } from "@/lib/deferredComponent"

const { Component: TicketT3CodeStartPage } = deferredComponent(() =>
  import("@/features/t3code/components/StartTicketPage").then(
    (mod) => mod.TicketT3CodeStartPage
  )
)

import { SettingsCommands } from "./components/SettingsCommands"
import { ShortcutSheetPage } from "./components/ShortcutSheet"
import { ThemeCommands } from "./components/ThemeCommands"
import type { CommandPage } from "./lib/commandMenu"
import type { CommandPageProps } from "./lib/commandPages"

const selectionPage = (
  Page: ComponentType<ComponentProps<typeof TicketStatusCommands>>
) =>
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- it renders the Page it closes over, a use the rule doesn't see in JSX
  function SelectionCommandPage({
    context,
    chip,
    onBack,
    env
  }: CommandPageProps) {
    return context.ticket === null ? null : (
      <Page
        ticket={context.ticket}
        selection={context.selection}
        chip={chip}
        onBack={onBack}
        onClose={env.close}
      />
    )
  }

function TicketSprintPage({ context, chip, onBack, env }: CommandPageProps) {
  return context.ticket === null ? null : (
    <TicketSprintCommands
      ticket={context.ticket}
      selection={context.selection}
      chip={chip}
      onBack={onBack}
      onClose={env.close}
      onNewSprint={() => env.open("createSprint")}
    />
  )
}

const ticketPage = (Page: ComponentType<TicketPageProps>) =>
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- it renders the Page it closes over, a use the rule doesn't see in JSX
  function TicketCommandPage(props: CommandPageProps) {
    return props.context.ticket === null ? null : (
      <Page {...props} ticket={props.context.ticket} />
    )
  }

const markPage = (kind: MarkPickKind) =>
  function MarkTicketPage({ context, chip, onBack, env }: CommandPageProps) {
    return context.ticket === null ? null : (
      <MarkTicketCommand
        ticket={context.ticket}
        kind={kind}
        chip={chip}
        onBack={onBack}
        onDone={env.close}
        onDuplicate={() => env.open("ticketDuplicate")}
      />
    )
  }

const sprintPage = (Page: ComponentType<SprintPageProps>) =>
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- it renders the Page it closes over, a use the rule doesn't see in JSX
  function SprintCommandPage(props: CommandPageProps) {
    return props.context.sprint === null ? null : (
      <Page {...props} sprint={props.context.sprint} />
    )
  }

const COMMAND_PAGES: Readonly<
  Record<Exclude<CommandPage, "root">, ComponentType<CommandPageProps>>
> = {
  ticketStatus: selectionPage(TicketStatusCommands),
  ticketPriority: selectionPage(TicketPriorityCommands),
  ticketAssignee: selectionPage(TicketAssigneeCommands),
  ticketSprint: TicketSprintPage,
  ticketMove: ticketPage(TicketMovePage),
  ticketMarkAs: MarkAsCommands,
  ticketEstimate: ticketPage(TicketEstimatePage),
  ticketDue: ticketPage(TicketDuePage),
  ticketType: ticketPage(TicketTypePage),
  ticketTags: ticketPage(TicketTagsPage),
  ticketParent: ticketPage(TicketParentPage),
  ticketSubTicket: ticketPage(TicketSubTicketPage),
  ticketCreateRelated: ticketPage(TicketCreateRelatedPage),
  ticketRemoveRelation: ticketPage(TicketRemoveRelationPage),
  ticketArchive: ticketPage(TicketArchivePage),
  ticketFlag: ticketPage(TicketFlagPage),
  ticketDuplicate: MarkDuplicatePage,
  ticketDelete: ticketPage(TicketDeletePage),
  githubRegisterApp: GithubRegisterAppCommand,
  githubInstallApp: GithubInstallAppCommand,
  ticketBranch: ticketPage(TicketBranchCommand),
  ticketLinkBranch: ticketPage((props) => (
    <TicketBranchPickCommand {...props} mode="link" />
  )),
  ticketStackBranch: ticketPage((props) => (
    <TicketBranchPickCommand {...props} mode="stack" />
  )),
  ticketAgent: ticketPage(TicketT3CodeStartPage),
  switchOrg: SwitchOrgCommands,
  switchProject: SwitchProjectPage,
  createProject: CreateProjectPage,
  createSprint: CreateSprintPage,
  saveView: SaveViewPage,
  createTicket: CreateTicketPage,
  sendFeedback: SendFeedbackPage,
  theme: ThemeCommands,
  settings: SettingsCommands,
  shortcuts: ShortcutSheetPage,
  editorPreference: EditorPreferenceCommands,
  viewFilter: ViewFilterPage,
  "filter:type": (props) => (
    <ViewFilterDimensionPage {...props} dimension="type" />
  ),
  "filter:assignee": (props) => (
    <ViewFilterDimensionPage {...props} dimension="assignee" />
  ),
  "filter:sprint": (props) => (
    <ViewFilterDimensionPage {...props} dimension="sprint" />
  ),
  "filter:epic": (props) => (
    <ViewFilterDimensionPage {...props} dimension="epic" />
  ),
  "filter:estimate": (props) => (
    <ViewFilterDimensionPage {...props} dimension="estimate" />
  ),
  "filter:due": (props) => (
    <ViewFilterDimensionPage {...props} dimension="due" />
  ),
  "filter:tags": (props) => (
    <ViewFilterDimensionPage {...props} dimension="tags" />
  ),
  sprintSchedule: sprintPage(SprintSchedulePage),
  sprintComplete: sprintPage(SprintCompletePage),
  sprintLength: sprintPage(SprintLengthPage),
  sprintRename: sprintPage(SprintRenamePage),
  sprintEdit: sprintPage(EditSprintPage),
  sprintAddTickets: sprintPage(SprintAddTicketsPage),
  sprintDelete: sprintPage(SprintDeletePage),
  sprintPlan: sprintPage(SprintPlanPage),
  "mark:blockedBy": markPage("blockedBy"),
  "mark:blocking": markPage("blocking"),
  "mark:related": markPage("related"),
  "mark:duplicateOf": markPage("duplicateOf")
}

export function CommandSubpage({
  page,
  ...props
}: CommandPageProps & Readonly<{ page: keyof typeof COMMAND_PAGES }>) {
  const Page = COMMAND_PAGES[page]
  return <Page {...props} />
}
