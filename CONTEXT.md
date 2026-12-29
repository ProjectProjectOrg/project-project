# ProjectProject

The domain language. Use these words in code, UI copy, commits and tickets, and avoid the listed alternatives. When a term here is wrong or missing, fix it in the same PR.

## Language

### Organizations and people

**Organization** (org):
The tenant. Owns people, projects, integrations, storage and the org-level library. Every URL and markdown path starts with the org slug.
_Avoid_: Workspace, team, tenant (in UI)

**Org role**:
`owner`, `admin`, `member` or `guest`. Governs the org: its people, integrations and projects.

**Project role**:
`pm`, `developer`, `tester` or `client`. One per person per project. A project always keeps at least one PM.
_Avoid_: Project admin, project owner

**Member**:
A user with accepted access to a project.
_Avoid_: Pending member, invitee

**Reference to fix**:
A mention or link in a ticket description that doesn't resolve on this instance, listed for PMs after an import. Saving a description keeps mentions it already had even if they don't resolve; only new mentions must resolve.
_Avoid_: Broken link, dead mention

**Imported author**:
A person named on comments or activity who has no account on this instance, kept by display name, source (`jira` or `projectproject`) and their id there. Migrations and imports create them for people nobody linked; no account is created.
_Avoid_: Ghost user, external user

**Pending project member**:
An email address with a pending invitation that will grant project access if accepted.
_Avoid_: Member, user

### Projects and tickets

**Project**:
A set of tickets, sprints and settings inside an org. Identified by its slug in URLs and by its **project key** in ticket ids.

**Project key**:
The uppercase prefix of a project's ticket ids (`PP` in `PP-12`). Older projects use `T`.
_Avoid_: Prefix, code

**Former key**:
A key a project used before, kept in `project.md` as `formerKeys`. No other project in the org can take it, and git branches and pull requests that name it (`T-12`) still link to the ticket under the current key (`PP-12`).
_Avoid_: Alias, old prefix

**Project export**:
One `.tar.gz` file holding a project's markdown, its Postgres rows, the people it references and its attachment bytes, without integrations or credentials. A PM or org admin downloads it to move the project to another instance.
_Avoid_: Backup, dump

**Ticket**:
A unit of work, stored as one markdown file. Has a ticket type or no type, a status, a priority (`low`, `med`, `high`), tags, assignees, an optional estimate and an optional due date.
_Avoid_: Issue, task, card (except for the board's visual card)

**Epic**:
A ticket of type `epic`. It can hold sub-tickets of any type.

**Sub-ticket**:
A ticket with a parent. An epic, a ticket with no parent, or a child of an epic can be a parent, so nesting stops two levels below an epic.
_Avoid_: Child issue, subtask

**Move**:
Taking a ticket, with its sub-tickets, to another project in the same org. It gets a new id there and remembers the old ones in `movedFrom`, so old links and mentions keep resolving.
_Avoid_: Transfer, migrate (that is the Jira import)

**Relation**:
A link between two tickets in one project: **blocked by** (and its reverse, **blocking**), **related**, or **duplicate of** (and its reverse, **duplicates**). The ticket that waits stores `blockedBy`, a duplicate stores `duplicateOf`, and `relatedTo` stays on the ticket it was added from. A ticket is **blocked** while any blocker is unarchived and not finished. The UI calls setting one a **mark** ("Mark as blocked by…").
_Avoid_: Link (for relations), dependency (except "blocked by"), issue link

**Flag**:
A marker that a ticket needs attention, with an optional markdown reason and who set it when. It doesn't change the status and isn't a **Relation**: it points at no other ticket. Moving the ticket to a finished status removes it. The UI sets it from "Mark as → Flagged".
_Avoid_: Blocked (for a flag), impediment

**Thread**:
A top-level comment and its **replies**. Replies are one level deep: replying to a reply adds to the same thread, and each reply stores `replyTo` with the id of the thread's first comment. When the first comment is deleted, each reply stands as a comment on its own. Anyone who can comment can **resolve** a thread from any of its comments: its first comment records who and when, the replies between the first and last comment fold away, and the thread takes no replies until it is **reopened**. A ticket created from a comment is listed under that comment (`tickets` in its frontmatter) and, unless it's a sub-ticket, related to the ticket it came from.
_Avoid_: Conversation, nested comments

**Subscribe**:
A person's subscription to one ticket, so the ticket's updates reach them. You are subscribed to a ticket when you create it, are assigned to it, comment on it or are mentioned in it, and you can subscribe or **unsubscribe** by hand. An unsubscribe sticks until you are assigned or mentioned again. **Subscribers** are everyone subscribed to a ticket.
_Avoid_: Follow, watch

**Inbox**:
A person's list of tickets that need their attention in one organisation, one row per ticket. A **direct** row is for you whether or not you're subscribed (you were assigned or mentioned) and resolves itself when the ticket finishes or is archived, you're unassigned, or you reply after the mention. Other rows come from tickets you're subscribed to and are done once read. Your agent's actions count as yours.
_Avoid_: Notifications (for the rows), feed

**Status**:
A project-defined column a ticket moves through. Projects start with `todo`, `in_progress` and `done` and can add their own.

**Status phase**:
`unstarted`, `started` or `finished`, stored on each status. `todo`, `in_progress` and `done` stay in their own phase; other statuses can sit anywhere in any phase, including before a built-in. Logic that asks "is this ticket done?" asks the phase, never a status slug.

**Tag**:
A project-scoped label with a colour from the tag wheel.
_Avoid_: Label

**Estimate**:
A ticket's size in the project's **estimation mode**: `points`, `tshirt`, `time`, or `off`. An estimate in a unit the project no longer uses is **stale**.

**Due date**:
The calendar day a ticket or epic was promised for, without a time or time zone. Independent of sprint dates. On an epic it is the milestone. Changing an existing date to another is a **move**; the first date is never one.
_Avoid_: Target date, end date

### Planning

**Group**:
The storage concept behind sprints: a markdown file under `groups/` with a kind. In practice every group is a **sprint**.
_Avoid_: Using "group" in UI copy

**Sprint**:
A group of tickets with optional start and end dates, planned by the PM and completed when it ends. Each ticket names its sprint in its own frontmatter; the sprint file holds no ticket list.

**Sprint snapshot**:
The tickets a sprint held when it was completed, with the status and estimate each had then, kept in the completed sprint's file.

**Backlog**:
The tickets in no sprint.

**Rank**:
A ticket's one position in its project's manual order, stored as a fractional index in its frontmatter. Every list, sprint and board orders by it under **Manual** ordering, so moving a ticket moves it everywhere; planning it into a sprint keeps its place. New tickets go on top.
_Avoid_: "sprint order", "backlog order" (there is only one order)

**Saved view**:
A named set of filters, sort and layout that opens either the backlog or the current sprint (whichever sprint is running when it opens). A **shared view** belongs to the project, lives in `views/<key>.md` and only PMs manage it. A **personal view** belongs to one member and is one of their sidebar pins: unpinning it deletes it.
_Avoid_: "filter preset", "saved search"

### Docs

**Doc**:
A page of markdown with a title and a fixed id. It can have pages under it.
_Avoid_: Article, note, wiki page

**Doc space**:
Where a doc lives, which decides who can open it. **Personal** docs are one member's own: nobody else can read them, not even an org owner. **General** docs belong to the organization, for every member except guests. **Project** docs belong to a project and follow its project roles. A space holds a tree of docs, and moving a doc to another space takes the docs under it along and keeps their ids.
_Avoid_: Scope, folder, private docs, org docs, shared docs

### Git

**GitHub App**:
A GitHub App an organization registered from its settings. Its credentials are stored encrypted, and an organization can have several.

**Installation**:
One GitHub App installed on one GitHub account. It grants access to that account's repositories, and org admins choose which projects may use it.

**Connected repository**:
A GitHub repository a project is connected to through an installation. A project can connect several; the first is its **default repository**. A repository is connected to at most one project per organization.

**Linked branch**:
A branch recorded on a ticket, with its base, PR number, PR state and whether it has **landed** (merged into the default branch, directly, through its base's later merge or as part of a GitHub stack). A ticket's branches all live in one connected repository.

**Stack** / **stack layer**:
A chain of branches where each one's base is the branch before it. Each branch in the chain is a layer; a ticket's own branch is the bottom layer.

**Ignored branch**:
A branch a person removed from a ticket. It is never linked automatically again.

**Git automation**:
Project rules that move a ticket to a status on a git event: branch linked, PR opened (draft or ready), merged or closed, branch deleted.

### Library

**Library**:
The ticket types and blocks of an org or a project. It resolves in three layers: built in, org, project. An item can override the item with the same key in the layer below, and a project can hide one.

**Ticket type**:
What kind of work a ticket is, defined in the library: a key, name, icon, colour, description, default priority, default tags and a starting description. Feature (`feat`), Bug (`bug`), Chore (`chore`) and Epic (`epic`) are built in; an org or a project can edit its own copy of them and add its own types. A ticket has one of its project's types or no type; only `epic` makes a ticket an epic.
_Avoid_: Template, issue type

**Starting description**:
The body of a ticket type: the markdown a new ticket of that type starts with. It can reference blocks, which are filled in from their current definition when the ticket is created.
_Avoid_: Template, default template

**Block**:
A named, reusable piece of markdown inserted into a ticket body as `<block type="…">…</block>`. Seven blocks are built in. On screen a block is called a section.

**Built-in**:
A ticket type or block that exists in every org without a file. It can be overridden or hidden, never deleted.

### Surfaces and delivery

**Tool catalog**:
The one set of typed tools in `packages/shared/src/tools`, served over MCP and to the CLI.

**pp**:
The CLI. Always lowercase in prose and code.
_Avoid_: PP CLI (except on the OAuth consent screen)

**Release channel**:
`nightly` or `stable`. Nightly builds `main`; stable promotes a soaked nightly.

## Relationships

- An **Organization** has many **Projects**; a person reaches a project only through the org.
- A **Member** has exactly one **project role** on a project.
- A **Pending project member** belongs to exactly one pending organization invitation and one project.
- A **Pending project member** becomes a **Member** only when the invitation is accepted.
- A project detail includes both **Members** and **Pending project members** for the members list.
- **Pending project members** are transient database-backed invite state, not markdown frontmatter.
- Re-inviting the same **Pending project member** updates the existing pending project role instead of creating a duplicate invite.
- Only an owner may change a **Pending project member** role.
- Only an owner may invite or promote someone into the admin role; admins may invite members only.
- A **Pending project member** can be canceled from the project members list.
- Resending a **Pending project member** invitation is not part of the current flow.
- Canceling a **Pending project member** removes that project grant; the underlying organization invitation is canceled only when no project grants remain.
- A **Pending project member** is displayed by email, not by a user profile, until the invitation is accepted.
- A **Ticket** is in at most one **Sprint**, open or completed; otherwise it is in the **Backlog**.
- A **Ticket** has exactly one **Rank**; its sprint records membership only, not order.
- A **Ticket** has at most one parent: an **Epic**, a ticket without a parent, or a child of an **Epic**.
- A **Ticket** can have several **linked branches**, forming **stacks**.
- A **Ticket** can have any number of **Relations** to other tickets in its project. A blocking relation can't form a loop, and a duplicate can't point at another duplicate.
- Marking a **Ticket** a duplicate archives it; restoring it drops the duplicate relation.

## Example Dialogue

> **Dev:** "Should the pending invite show in the members list?"
> **Domain expert:** "Yes, visually. But it is a **Pending project member**, not a **Member**, because it does not grant access until the invitation is accepted."

> **Dev:** "Can I check `status === 'done'` to hide finished tickets?"
> **Domain expert:** "No. Projects add their own finished statuses next to `done`. Ask the **status phase**."

## Flagged Ambiguities

- "member" was used to mean both accepted project access and pending invitees. Resolved: **Member** only means accepted access; **Pending project member** means an invite grant waiting for acceptance.
- "epic" is both a ticket type and a `GroupKind` (`sprint`, `epic`, `milestone`, `other`). Resolved: an **Epic** is a ticket; the non-sprint group kinds are unused.
