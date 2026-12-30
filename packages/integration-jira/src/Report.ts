import { sha256Hex } from "@pp/db/sha256"
import {
  ATTACHMENT_MAX_BYTES,
  attachmentUploadContentType,
  isAllowedAttachmentContentType,
  type JiraMigrationFinding,
  type JiraSkippedAttachment
} from "@pp/shared"
import { Option, Predicate, Schema } from "effect"

import { rewriteJiraReferences } from "./Adf"
import { ATTACHMENT_MAX_LABEL, jiraIssueUrl } from "./Findings"
import {
  decodeUnknownJiraCustomFieldValuesSync,
  isCoverageLimited,
  JiraConvertedText,
  JiraManifestSourceV2,
  canonicalJiraJson
} from "./Manifest"
import { jiraRestrictionPolicy } from "./Mappings"
import type {
  JiraPreparedPublicationV1,
  JiraAttachmentOutcome
} from "./PublicationPlan"

const decodeConvertedTextOption = Schema.decodeUnknownOption(JiraConvertedText)

const archivedText = <A extends Schema.Json | null>(value: A) => {
  const text = decodeConvertedTextOption(value)
  return Option.isSome(text) && Predicate.isObject(value)
    ? (Object.assign({}, value, {
        markdown: rewriteJiraReferences(text.value, new Map()),
        references: text.value.references.map(
          ({ placeholder: _placeholder, ...reference }) => reference
        )
      }) as A)
    : value
}

const decodeUnknownAttachmentOutcomesSync = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ kind: Schema.String }))
)

const decodeUnknownCoverageEntriesSync = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      category: Schema.String,
      visibility: Schema.String,
      reason: Schema.NullOr(Schema.String)
    })
  )
)

const decodeUnknownJiraManifestSourceV2Sync =
  Schema.decodeUnknownSync(JiraManifestSourceV2)
const table = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>
) =>
  rows.length === 0
    ? "_None._"
    : [
        `| ${headers.join(" | ")} |`,
        `| ${headers.map(() => "---").join(" | ")} |`,
        ...rows.map((row) => `| ${row.join(" | ")} |`)
      ].join("\n")

const escapeCell = (value: string) => value.replace(/\|/g, "\\|")

const ArchiveExclusion = Schema.Struct({
  sourceId: Schema.String,
  category: Schema.String,
  restrictionSource: Schema.String,
  contentSha256: Schema.String,
  excludedReason: Schema.String
})
export const JiraPlannedArchive = Schema.Struct({
  version: Schema.Literal(1),
  manifestVersion: Schema.Literal(2),
  migrationId: Schema.String,
  source: Schema.JsonObject,
  restrictionPolicy: Schema.Literals(["exclude", "include"]),
  categories: Schema.Record(Schema.String, Schema.Array(Schema.Json)),
  exclusions: Schema.Array(ArchiveExclusion),
  mappings: Schema.JsonObject,
  attachmentOutcomes: Schema.Array(Schema.Json),
  schemaVersions: Schema.Array(Schema.Json),
  converterVersions: Schema.Array(Schema.Json)
})

const decodeUnknownJiraPlannedArchiveSync =
  Schema.decodeUnknownSync(JiraPlannedArchive)

const ArchivedIssueLink = Schema.Struct({
  id: Schema.NonEmptyString,
  key: Schema.NonEmptyString,
  issueNumber: Schema.Int
})

const decodeUnknownArchivedDestinationKeySync = Schema.decodeUnknownSync(
  Schema.Struct({ destination: Schema.Struct({ key: Schema.NonEmptyString }) })
)

const decodeUnknownArchivedIssueLinkSync =
  Schema.decodeUnknownSync(ArchivedIssueLink)

const ArchivedAttachmentLink = Schema.Struct({
  id: Schema.NonEmptyString,
  issueId: Schema.NonEmptyString,
  filename: Schema.NonEmptyString,
  mimeType: Schema.NonEmptyString,
  byteSize: Schema.Int
})

const decodeUnknownArchivedAttachmentLinkSync = Schema.decodeUnknownSync(
  ArchivedAttachmentLink
)

const ArchivedSkippedOutcome = Schema.Struct({
  sourceAttachmentId: Schema.NonEmptyString,
  kind: Schema.Literal("skipped")
})

const recordsById = (records: ReadonlyArray<Schema.Json>) =>
  new Map(
    records.flatMap((item) =>
      Predicate.isObject(item) && Predicate.isString(item.id)
        ? [[item.id, item] as const]
        : []
    )
  )

export const skippedAttachmentsForArchive = (
  archive: typeof JiraPlannedArchive.Type,
  destination: Readonly<{
    orgSlug: string
    projectSlug: string
    siteUrl: string
  }>
) => {
  const site = new URL(destination.siteUrl)
  if (site.protocol !== "https:") throw new Error("Invalid Jira site URL")
  const issues = recordsById(archive.categories.issues ?? [])
  const attachments = recordsById(archive.categories.attachments ?? [])
  const destinationKey = decodeUnknownArchivedDestinationKeySync(
    archive.mappings
  ).destination.key
  return archive.attachmentOutcomes
    .filter(Schema.is(ArchivedSkippedOutcome))
    .map((outcome) => {
      const attachment = decodeUnknownArchivedAttachmentLinkSync(
        attachments.get(outcome.sourceAttachmentId)
      )
      const issue = decodeUnknownArchivedIssueLinkSync(
        issues.get(attachment.issueId)
      )
      const ticketId = `${destinationKey}-${issue.issueNumber}`
      const contentType = attachmentUploadContentType(
        attachment.filename,
        attachment.mimeType
      )
      const replacement = !isAllowedAttachmentContentType(contentType)
        ? "unsupported_type"
        : attachment.byteSize <= 0 || attachment.byteSize > ATTACHMENT_MAX_BYTES
          ? "too_large"
          : "available"
      return {
        sourceAttachmentId: outcome.sourceAttachmentId,
        filename: attachment.filename,
        sourceIssueKey: issue.key,
        targetTicketId: ticketId,
        sourceIssueUrl: jiraIssueUrl(site.origin, issue.key),
        targetTicketUrl: `/orgs/${encodeURIComponent(destination.orgSlug)}/projects/${encodeURIComponent(destination.projectSlug)}/tickets/${encodeURIComponent(ticketId)}`,
        replacement
      } satisfies JiraSkippedAttachment
    })
}
export const JiraPlannedReport = Schema.Struct({
  version: Schema.Literal(1),
  partialSuccess: Schema.Boolean,
  nativeCounts: Schema.Record(Schema.String, Schema.Int),
  archivedCounts: Schema.Record(Schema.String, Schema.Int),
  markdown: Schema.String
})

const decodeUnknownJiraPlannedReportSync =
  Schema.decodeUnknownSync(JiraPlannedReport)
export function buildJiraArchiveV2(
  prepared: JiraPreparedPublicationV1,
  outcomes: ReadonlyArray<JiraAttachmentOutcome>,
  findings: ReadonlyArray<JiraMigrationFinding> = []
) {
  const manifest = prepared.manifest
  const exclude = jiraRestrictionPolicy(prepared.configuration) === "exclude"
  const restrictions = new Map(
    manifest.restrictions.map((x) => [`${x.targetKind}:${x.targetId}`, x])
  )
  const restriction = (kind: string, id: string) =>
    exclude ? restrictions.get(`${kind}:${id}`) : undefined
  const excludedIssue = (id: string) => restriction("issue", id)
  const values = new Map(
    prepared.source.artifacts.map((x) => [x.ref.key, x.value])
  )
  const exclusions: Array<typeof ArchiveExclusion.Type> = []
  const tombstone = (
    category: string,
    sourceId: string,
    restrictionSource: string,
    content: Schema.Json,
    excludedReason = "excluded_by_user"
  ) => {
    const row = {
      sourceId,
      category,
      restrictionSource,
      contentSha256: sha256Hex(canonicalJiraJson(content)),
      excludedReason
    }
    exclusions.push(row)
    return row
  }
  const categories: Record<string, ReadonlyArray<Schema.Json>> = {}
  categories.issues = manifest.issues.map(
    ({ descriptionArtifact, ...issue }) => {
      const description =
        descriptionArtifact === null
          ? null
          : values.get(descriptionArtifact.key)!
      const restricted = excludedIssue(issue.id)
      return restricted
        ? tombstone("issues", issue.id, restricted.source, {
            ...issue,
            description
          })
        : { ...issue, description: archivedText(description) }
    }
  )
  categories.comments = manifest.comments.map(
    ({ bodyArtifact, ...comment }) => {
      const body = values.get(bodyArtifact.key)!
      const restricted =
        restriction("comment", comment.id) ?? excludedIssue(comment.issueId)
      return restricted
        ? tombstone("comments", comment.id, restricted.source, {
            ...comment,
            body
          })
        : { ...comment, body: archivedText(body) }
    }
  )
  categories.worklogs = manifest.worklogs.map(
    ({ bodyArtifact, ...worklog }) => {
      const body = bodyArtifact === null ? null : values.get(bodyArtifact.key)!
      const restricted =
        restriction("worklog", worklog.id) ?? excludedIssue(worklog.issueId)
      return restricted
        ? tombstone("worklogs", worklog.id, restricted.source, {
            ...worklog,
            body
          })
        : { ...worklog, body: archivedText(body) }
    }
  )
  categories.attachments = manifest.attachments.map(
    ({ metadataArtifact, ...attachment }) => {
      const restricted = excludedIssue(attachment.issueId)
      return restricted
        ? tombstone("attachments", attachment.id, restricted.source, attachment)
        : exclude
          ? attachment
          : { ...attachment, raw: values.get(metadataArtifact.key)! }
    }
  )
  categories.customFields = manifest.customFields.map(
    ({ valuesArtifact, ...field }) => ({
      ...field,
      values: decodeUnknownJiraCustomFieldValuesSync(
        values.get(valuesArtifact.key)
      ).map((value) =>
        excludedIssue(value.issueId)
          ? tombstone(
              "customFields",
              `${field.id}:${value.issueId}`,
              excludedIssue(value.issueId)!.source,
              value
            )
          : value
      )
    })
  )
  const owned = {
    changelogs: manifest.changelogs,
    watchers: manifest.watchers,
    votes: manifest.votes,
    ranks: manifest.ranks
  }
  for (const [category, records] of Object.entries(owned))
    categories[category] = records.map((record) =>
      excludedIssue(record.issueId)
        ? tombstone(
            category,
            record.id,
            excludedIssue(record.issueId)!.source,
            record
          )
        : record
    )
  categories.rawArtifacts = exclude
    ? manifest.rawArtifacts.map((ref) => {
        const row = {
          sourceId: ref.key,
          category: "rawArtifacts",
          restrictionSource: "mixed-envelope",
          contentSha256: ref.sha256,
          excludedReason: "opaque_envelope_content_omitted"
        }
        exclusions.push(row)
        return { ...row, byteSize: ref.byteSize }
      })
    : manifest.rawArtifacts.map((ref) => ({ ref, raw: values.get(ref.key)! }))
  const metadata = {
    fieldDefinitions: manifest.fieldDefinitions,
    workflows: manifest.workflows,
    identities: manifest.identities,
    statuses: manifest.statuses,
    issueTypes: manifest.issueTypes,
    priorities: manifest.priorities,
    components: manifest.components,
    parentsSubtasks: manifest.parentsSubtasks,
    epics: manifest.epics,
    sprints: manifest.sprints,
    versionsReleases: manifest.versionsReleases,
    links: manifest.links,
    restrictions: manifest.restrictions,
    productApps: manifest.productApps,
    coverage: manifest.coverage,
    warnings: manifest.warnings
  }
  for (const [category, records] of Object.entries(metadata))
    categories[category] = records
  categories.findings = findings
  return decodeUnknownJiraPlannedArchiveSync({
    version: 1,
    manifestVersion: 2,
    migrationId: manifest.migrationId,
    source: {
      ...manifest.source,
      description: archivedText(prepared.source.projectDescription)
    },
    restrictionPolicy: jiraRestrictionPolicy(prepared.configuration),
    categories,
    exclusions: exclusions.toSorted((a, b) =>
      `${a.category}:${a.sourceId}`.localeCompare(
        `${b.category}:${b.sourceId}`,
        "en"
      )
    ),
    mappings: prepared.configuration,
    attachmentOutcomes: outcomes,
    schemaVersions: [
      ...manifest.schemaVersions,
      { id: "archive", version: "1" },
      { id: "publication-plan", version: "1" }
    ],
    converterVersions: manifest.converterVersions
  })
}

export type JiraReportCount = Readonly<{
  label: string
  found: number
  imported: number
}>

export type JiraReportSummary = Readonly<{
  destination: Readonly<{
    orgSlug: string
    slug: string
    key: string
    name: string
  }>
  counts: ReadonlyArray<JiraReportCount>
}>

type JiraFindingSection = "attention" | "left-out" | "changed" | "archive"

type JiraFindingKindInfo = Readonly<{
  section: JiraFindingSection
  title: string
  guidance: string
}>

const ATTACH_BY_HAND =
  "Download each file from its Jira issue and attach it to the ticket if you still need it."

const JIRA_FINDING_KINDS = new Map<string, JiraFindingKindInfo>(
  Object.entries({
    "attachment-skipped": {
      section: "attention",
      title: "Attachments not copied",
      guidance: `${ATTACH_BY_HAND} Files must be between 1 byte and ${ATTACHMENT_MAX_LABEL} and of a supported type.`
    },
    "attachment-failed": {
      section: "attention",
      title: "Attachments that failed to copy",
      guidance: ATTACH_BY_HAND
    },
    "embedded-file-unresolved": {
      section: "attention",
      title: "Embedded files that could not be matched",
      guidance:
        "The file name is shown in the text where the file was. Find the file on the Jira issue and add it by hand."
    },
    "source-reference-repaired": {
      section: "attention",
      title: "Jira values added from the issues that use them",
      guidance:
        "Jira's project lists did not include these statuses, types, priorities, components or versions, so they were taken from the issues themselves. Check how they were mapped in set up."
    },
    "source-duplicate-dropped": {
      section: "attention",
      title: "Records Jira returned twice",
      guidance:
        "Only the first copy of each was imported. Nothing is missing unless the copies differed in Jira."
    },
    "source-collection-unreadable": {
      section: "attention",
      title: "Jira data that could not be read",
      guidance:
        "Jira returned this data in a form that could not be read, so it was skipped. Check the Jira issue and add anything important by hand."
    },
    "source-visibility-limited": {
      section: "attention",
      title: "Data Jira returned only in part",
      guidance:
        "Check what the connected Jira account may see, then scan again if the missing data matters."
    },
    "assignee-unlinked": {
      section: "attention",
      title: "Assignees not linked to a member",
      guidance:
        "Assign these tickets by hand, or invite the person and assign them once they join."
    },
    "issue-excluded": {
      section: "left-out",
      title: "Restricted issues left out",
      guidance:
        "These stay in Jira only. Their sub-tickets were imported without a parent (see Parent links not kept)."
    },
    "comment-excluded": {
      section: "left-out",
      title: "Restricted comments left out",
      guidance: "These comments stay in Jira only."
    },
    "tag-skipped": {
      section: "left-out",
      title: "Labels and components skipped",
      guidance:
        "You chose not to import these as tags. They are still on the Jira issues and in archive.json."
    },
    "estimate-not-representable": {
      section: "left-out",
      title: "Estimates that could not be kept",
      guidance: "Set these estimates by hand if you need them."
    },
    "time-estimates-not-imported": {
      section: "left-out",
      title: "Time estimates not imported",
      guidance: "The original values are in archive.json."
    },
    "due-date-unreadable": {
      section: "left-out",
      title: "Due dates that could not be read",
      guidance: "Set these due dates by hand if you need them."
    },
    "issue-key-changed": {
      section: "changed",
      title: "Ticket keys",
      guidance: ""
    },
    "parent-dropped": {
      section: "changed",
      title: "Parent links not kept",
      guidance: "Set a parent by hand where one should exist."
    },
    "restricted-content-included": {
      section: "changed",
      title: "Restricted content now visible to the project",
      guidance:
        "Everyone with access to the project can read these. Remove them if that is not intended."
    },
    "assignee-invited": {
      section: "changed",
      title: "Assignees waiting for an invitation",
      guidance: ""
    },
    "reporter-replaced": {
      section: "changed",
      title: "Reporters recorded as you",
      guidance: ""
    },
    "comment-author-unlinked": {
      section: "changed",
      title: "Comment authors kept as Jira names",
      guidance: ""
    },
    "tag-renamed": {
      section: "changed",
      title: "Labels and components renamed as tags",
      guidance: ""
    },
    "tags-merged": {
      section: "changed",
      title: "Labels and components merged into one tag",
      guidance: ""
    },
    "due-date-as-text": {
      section: "changed",
      title: "Due dates",
      guidance: ""
    },
    "resolution-as-text": {
      section: "changed",
      title: "Resolutions",
      guidance: ""
    },
    "text-degraded": {
      section: "changed",
      title: "Formatting that did not convert exactly",
      guidance:
        "The text is all there; only the formatting named here changed. The original Jira document is in archive.json."
    },
    "archive-only": {
      section: "archive",
      title: "Records with no place in ProjectProject",
      guidance: ""
    }
  })
)

const SECTION_HEADINGS: ReadonlyArray<readonly [JiraFindingSection, string]> = [
  ["attention", "Needs your attention"],
  ["left-out", "Left out"],
  ["changed", "Changed on the way in"],
  ["archive", "Kept only in the archive"]
]

const REPORT_ROW_LIMIT = 200

const ticketLink = (summary: JiraReportSummary, ticketId: string | null) =>
  ticketId === null
    ? ""
    : `[${escapeCell(ticketId)}](/orgs/${encodeURIComponent(summary.destination.orgSlug)}/projects/${encodeURIComponent(summary.destination.slug)}/tickets/${encodeURIComponent(ticketId)})`

const kindInfo = (kind: string) =>
  JIRA_FINDING_KINDS.get(kind) ??
  ({
    section: "attention",
    title: kind,
    guidance: ""
  } satisfies JiraFindingKindInfo)

function renderFindingSection(
  summary: JiraReportSummary,
  findings: ReadonlyArray<JiraMigrationFinding>,
  section: JiraFindingSection,
  heading: string
) {
  const kinds = [
    ...new Set(
      findings.flatMap(({ kind }) =>
        kindInfo(kind).section === section ? [kind] : []
      )
    )
  ]
  if (kinds.length === 0) return []
  return [
    `## ${heading}`,
    "",
    ...kinds.flatMap((kind) => {
      const info = kindInfo(kind)
      const rows = findings.filter((finding) => finding.kind === kind)
      const withTickets = rows.some((row) => row.ticketId !== null)
      const shown = rows.slice(0, REPORT_ROW_LIMIT)
      return [
        `### ${info.title}`,
        "",
        ...(info.guidance === "" ? [] : [info.guidance, ""]),
        table(
          withTickets
            ? ["Subject", "What happened", "Ticket"]
            : ["Subject", "What happened"],
          shown.map((row) => [
            row.jiraUrl === null
              ? escapeCell(row.subject)
              : `[${escapeCell(row.subject).replace(/[[\]]/g, "\\$&")}](${row.jiraUrl})`,
            escapeCell(row.consequence),
            ...(withTickets ? [ticketLink(summary, row.ticketId)] : [])
          ])
        ),
        ...(rows.length > shown.length
          ? [
              "",
              `…and ${rows.length - shown.length} more. The full list is under \`findings\` in archive.json.`
            ]
          : []),
        ""
      ]
    })
  ]
}

export function buildJiraReportV2(
  archive: typeof JiraPlannedArchive.Type,
  summary: JiraReportSummary,
  findings: ReadonlyArray<JiraMigrationFinding>
) {
  const archivedCounts = Object.fromEntries(
    Object.entries(archive.categories).map(([category, values]) => [
      category,
      values.length
    ])
  )
  const nativeCounts = Object.fromEntries(
    summary.counts.map(({ label, imported }) => [label, imported])
  )
  const outcomes = decodeUnknownAttachmentOutcomesSync(
    archive.attachmentOutcomes
  )
  const coverage = decodeUnknownCoverageEntriesSync(
    archive.categories.coverage ?? []
  )
  const source = decodeUnknownJiraManifestSourceV2Sync(archive.source)
  const partialSuccess =
    outcomes.some((x) => x.kind !== "copied") ||
    archive.exclusions.some((x) => x.excludedReason === "excluded_by_user") ||
    coverage.some((x) => isCoverageLimited(x.visibility)) ||
    findings.some((finding) => {
      const section = kindInfo(finding.kind).section
      return section === "attention" || section === "left-out"
    })
  const { destination } = summary
  const markdown = [
    "# Jira import report",
    "",
    `**${escapeCell(source.projectKey)} · ${escapeCell(source.projectName)}** from ${source.siteUrl} was imported into **${escapeCell(destination.key)} · ${escapeCell(destination.name)}** (\`${destination.orgSlug}/${destination.slug}\`).`,
    "",
    `Scanned ${source.scannedAt} as ${escapeCell(source.visibleAccount.displayName)}. Only what that Jira account could see was scanned; anything it could not see is not in ProjectProject and is not listed below.`,
    "",
    `Restricted content was **${archive.restrictionPolicy === "exclude" ? "left out" : "included"}**.`,
    "",
    "## At a glance",
    "",
    table(
      ["", "In Jira", "In ProjectProject"],
      summary.counts.map(({ label, found, imported }) => [
        label,
        `${found}`,
        `${imported}`
      ])
    ),
    "",
    findings.length === 0
      ? "Nothing was left out or changed beyond the mappings you chose."
      : "Differences are explained below, most urgent first.",
    "",
    ...SECTION_HEADINGS.flatMap(([section, heading]) =>
      renderFindingSection(summary, findings, section, heading)
    ),
    "## What came across as is",
    "",
    "Summaries, descriptions and comments as markdown; statuses, issue types and priorities through your mappings; labels and components as tags; sprints with their dates; epics and sub-tickets where ProjectProject can hold them; assignees, reporters and comment authors you linked to members; created and updated times; and the attachments not listed above. Jira issue keys in text link to the imported tickets, and every ticket ends with a note linking back to its Jira issue.",
    "",
    "## Technical details",
    "",
    `Migration \`${archive.migrationId}\`. The original Jira data, including every record listed here, is in \`archive.json\` beside this report.`,
    "",
    "### Archived records",
    "",
    table(
      ["Category", "Count"],
      Object.entries(archivedCounts)
        .toSorted(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, count]) => [key, `${count}`])
    ),
    "",
    "### Coverage",
    "",
    table(
      ["Category", "Visibility", "Reason"],
      coverage.map((x) => [
        escapeCell(x.category),
        x.visibility,
        escapeCell(x.reason ?? "")
      ])
    ),
    "",
    "### Schema and converter versions",
    "",
    `\`${canonicalJiraJson(archive.schemaVersions)}\``,
    "",
    `\`${canonicalJiraJson(archive.converterVersions)}\``,
    ""
  ].join("\n")
  return decodeUnknownJiraPlannedReportSync({
    version: 1,
    partialSuccess,
    nativeCounts,
    archivedCounts,
    markdown
  })
}
