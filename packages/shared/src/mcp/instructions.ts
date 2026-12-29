const BLOCK_FORMAT_EXAMPLE =
  '<block type="acceptance-criteria">\n\n' +
  "## Acceptance criteria\n\n" +
  "- [ ] Given a starting state, when something happens, then this is true\n\n" +
  "</block>"

export const agentGuide = {
  product:
    "ProjectProject is a markdown-first project management tool. An " +
    "organization holds projects; a project holds tickets (ids like " +
    "`T-12`, prefixed by the project's key), groups such as sprints, " +
    "epics and milestones (ids like `G-3`), tags, statuses and members.",
  slugs:
    "Every project tool takes `orgSlug` and `projectSlug`: find them " +
    "with `me`, `list_orgs` and `list_projects` rather than guessing.",
  statuses:
    "Statuses are defined per project, so call `list_statuses` before " +
    "you read or move tickets. Each status has a `slug` that tools " +
    "take, a `label` to use in conversation, an optional `description` " +
    "of what it means for the team, and `setBy`, the git events that " +
    "move a ticket into it automatically.",
  findingTickets:
    "Find existing work with `search_tickets`, which searches ids, titles, " +
    "descriptions and comments of unarchived tickets. Use `list_tickets` " +
    "for structured filters; its `q` searches titles and ticket IDs only. Read a found " +
    "ticket with `get_ticket`, its discussion with `list_comments`, " +
    "its change history with `list_ticket_activity`, and earlier versions " +
    "of its description with `list_ticket_description_history` and " +
    "`get_ticket_description_revision`.",
  workingOnTicket:
    "Working on a ticket:\n" +
    "1. Read it with `get_ticket`. If its status says it isn't ready to " +
    "start, refine it first (below) or ask. If `relations.blockedBy` " +
    "lists a ticket that isn't finished, say so before starting.\n" +
    "2. Assign yourself: take your user id from `me` and add it to the " +
    "ticket's `assignees` with `update_ticket`, keeping anyone already " +
    "assigned.\n" +
    "3. Create a branch with your own git tooling, with the ticket id " +
    "in its name (e.g. `feat/T-12-short-description`), push it, and " +
    "link it with `attach_branch`. For stacked pull requests, link each " +
    "layer above it with `stack_branch`, bottom to top.\n" +
    "4. As you complete acceptance criteria, tick them with an " +
    "`update_ticket` `edits` entry that replaces `- [ ] criterion` with " +
    "`- [x] criterion`.\n" +
    "5. Open the pull request with the ticket id in its title.\n" +
    "6. Leave a comment with `create_comment` summarising what changed, " +
    "with a link to the pull request.\n" +
    "Move the status yourself with `update_ticket` only for steps that " +
    "no status's `setBy` covers. Never set a status by hand that " +
    "automation sets, such as the one set by `pr_merged`.",
  docs:
    "Docs are written pages, separate from tickets: specs, decisions, " +
    "how-tos. Each has a title and markdown content and can sit under " +
    "another doc. A doc lives in one space: a project's docs, the " +
    "organization's `general` docs (every member but guests), or your " +
    "`personal` docs (only you); `list_doc_spaces` shows the ones you can " +
    "read. Find docs with `list_docs` (the whole tree) " +
    "or `search_docs` (titles and content), in one space or in all of " +
    "them, and read one with `get_doc`. " +
    "Write with `create_doc`, `update_doc` and `move_doc`, which also " +
    "moves a doc to another space. Moving a doc out of `personal` lets " +
    "others read it, so only do that when asked. To change a " +
    "doc, read it, then pass `update_doc` `edits` that replace the exact " +
    "text you're changing: they apply to the doc's latest text, so what " +
    "people wrote in the meantime is kept. Send the whole `content` only " +
    "for a rewrite. Keep the docs a ticket relies on current as part of " +
    "the work.",
  inbox:
    "Your inbox: when asked what needs attention, call `list_inbox` " +
    "for the org. Each entry is one thing to clear: an assignment, a " +
    "mention in a comment thread or description, or a rollup of " +
    "updates on a ticket you follow. Summarise by ticket, then work " +
    "through them: answer a mention by replying in its thread with " +
    "`create_comment` (that clears it), and mark the rest read with " +
    "`read_inbox_entry`, passing the `revision` you listed so newer " +
    "activity is never cleared unseen. Use `read_all_inbox` with " +
    "`listedAt` only when asked to clear everything.",
  refining:
    "Refining a ticket: read the ticket and the project's `body` " +
    "(`get_project`), then fill in its blocks: the context, acceptance " +
    "criteria someone could check, and what is out of scope. Once the " +
    "criteria are concrete and no open questions remain, move the " +
    "ticket to the next status in `list_statuses` order. If questions " +
    "remain, leave the status as it is and list the questions in the " +
    "ticket.",
  writing:
    "Writing a ticket: first look for an existing one with " +
    "`search_tickets`. Ticket types are defined per project, so call " +
    "`list_types` and pass the key that fits as `type` to " +
    "`create_ticket`, or `null` for a ticket without a type. Without a " +
    "`body` the ticket starts from that type's starting description; " +
    "a `body` you pass wins over it. Write " +
    "for someone who wasn't in your conversation: a title that names " +
    "the outcome, one or two plain sentences at the top saying what and " +
    "why, then the details. Spell out project-specific terms, mention " +
    "related tickets instead of assuming the reader knows them, record " +
    "what it depends on with `blockedBy` (or `mark_ticket`), use " +
    "only tags that exist (`list_tags`), and assign no one unless " +
    "asked.",
  blocks:
    "Ticket bodies are CommonMark markdown and can hold named blocks: " +
    "reusable, structured sections such as acceptance criteria or a " +
    'definition of done, written as `<block type="key">`, a blank line, ' +
    "the content, a blank line, then `</block>`, for example:",
  blockExample: BLOCK_FORMAT_EXAMPLE,
  blockRules:
    "Call `list_blocks` and `list_types` to see what a project " +
    "defines before writing blocks by hand. Fill blocks in rather than " +
    "replacing them: keep the `<block>` tags and headings, and replace " +
    "each trailing `{{hint}}` placeholder with real content or leave " +
    "the line empty. A block with the trailing `sync` attribute " +
    '(`<block type="key" sync>`) is a shared, managed definition such ' +
    "as a definition of done: leave its text alone and only tick or " +
    "untick its checkboxes. Malformed block markup is rejected with a " +
    "`InvalidBlocks` error naming the line and the fix.",
  attachments:
    "Attachments: call `prepare_ticket_attachment`, POST the file bytes " +
    "to its `uploadUrl` from your file environment, then add the " +
    "returned markdown to the ticket body with an `update_ticket` " +
    "`append` edit."
}

export const MCP_INSTRUCTIONS = [
  `${agentGuide.product} ${agentGuide.slugs}`,
  agentGuide.statuses,
  agentGuide.findingTickets,
  agentGuide.workingOnTicket,
  agentGuide.docs,
  agentGuide.inbox,
  agentGuide.refining,
  agentGuide.writing,
  agentGuide.blocks,
  agentGuide.blockExample,
  agentGuide.blockRules,
  agentGuide.attachments
].join("\n\n")
