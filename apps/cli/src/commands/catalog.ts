import {
  TicketActivityPage,
  TicketDescriptionHistory,
  TicketDescriptionRevisionContent,
  ToolCli,
  type ToolName,
  Tools
} from "@pp/shared"
import type { Tool } from "effect/ai"
import { Argument, Command, Flag } from "effect/cli"
import * as Console from "effect/Console"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

import { callTool, callToolAs } from "../client/callTool"
import { usage } from "../CliFailure"
import {
  formatDescriptionRevision,
  presentDescriptionHistory
} from "../output/descriptionHistory"
import { printResult } from "../output/format"
import { presentInboxEntry } from "../output/inbox"
import { pagingEnabled } from "../output/pager"
import { stdoutTerminal } from "../output/terminal"
import { quotedCommandText } from "../output/terminalText"
import {
  allPages,
  currentServer,
  explainDefault,
  resolveScope
} from "./context"
import { type Field, fieldsOf, flagName } from "./fields"
import { type RawFlags, toolInput } from "./input"
import { pagedList } from "./pagedList"
import { root } from "./root"
import { shapings } from "./shaping"

const SCOPE_FIELDS = new Set(["orgSlug", "projectSlug"])

const hints: Readonly<Record<Field["kind"], string>> = {
  string: "Text, or @file / @- to read it.",
  integer: "A whole number.",
  number: "A number.",
  boolean: "Pass --no-<flag> for false.",
  strings: "Repeat the flag for several values; pass '' to clear.",
  json: "JSON, or @file / @- to read it."
}

const describe = <P>(
  param: P,
  field: Field,
  withDescription: (description: string) => (param: P) => P
) =>
  withDescription(
    [
      field.description === undefined
        ? undefined
        : quotedCommandText(field.description),
      field.choices === undefined ? hints[field.kind] : undefined,
      field.required ? "Required." : undefined
    ]
      .filter((part) => part !== undefined && part !== "")
      .join(" ")
  )(param)

const argumentFor = (field: Field) => {
  const argument =
    field.description === undefined
      ? Argument.String(field.name)
      : Argument.String(field.name).pipe(
          Argument.withDescription(quotedCommandText(field.description))
        )
  return field.required ? argument : Argument.optional(argument)
}

const flagFor = (field: Field) => {
  const name = flagName(field.name)
  if (field.choices !== undefined && field.kind === "string") {
    return Flag.optional(
      describe(Flag.Literals(name, field.choices), field, Flag.withDescription)
    )
  }
  if (field.choices !== undefined && field.kind === "strings") {
    return describe(
      Flag.Literals(name, field.choices),
      field,
      Flag.withDescription
    ).pipe(Flag.atLeast(field.required ? 1 : 0))
  }
  return Match.value(field.kind).pipe(
    Match.when("integer", () =>
      Flag.optional(describe(Flag.Int(name), field, Flag.withDescription))
    ),
    Match.when("number", () =>
      Flag.optional(describe(Flag.Finite(name), field, Flag.withDescription))
    ),
    Match.when("boolean", () =>
      Flag.optional(describe(Flag.Boolean(name), field, Flag.withDescription))
    ),
    Match.when("strings", () =>
      describe(Flag.String(name), field, Flag.withDescription).pipe(
        Flag.atLeast(field.required ? 1 : 0)
      )
    ),
    Match.whenOr("string", "json", () =>
      Flag.optional(describe(Flag.String(name), field, Flag.withDescription))
    ),
    Match.exhaustive
  )
}

type CommandParam =
  | Flag.Flag<RawFlags[string]>
  | Argument.Argument<RawFlags[string]>

export type CatalogEntry = Readonly<{
  name: ToolName
  command: readonly [string, ...ReadonlyArray<string>]
  args: ReadonlyArray<string>
  fields: ReadonlyArray<Field>
  summary: string
  description: string
}>

const UnknownPage = Schema.Struct({
  items: Schema.Array(Schema.Json),
  nextCursor: Schema.NullOr(Schema.String)
}).annotate({ parseOptions: { onExcessProperty: "preserve" } })

const decodeUnknownPage = Schema.decodeUnknownEffect(UnknownPage)
const decodeActivityPage = Schema.decodeUnknownEffect(
  Schema.toEncoded(TicketActivityPage)
)
const decodeDescriptionHistory = Schema.decodeUnknownEffect(
  Schema.toEncoded(TicketDescriptionHistory)
)
const decodeDescriptionRevision = Schema.decodeUnknownEffect(
  Schema.toEncoded(TicketDescriptionRevisionContent)
)

const allFlag = Flag.Boolean("all").pipe(
  Flag.withDescription("Follow every page and print all results."),
  Flag.withDefault(false)
)

const pagerFlag = Flag.Boolean("pager").pipe(
  Flag.withDescription(
    "In a terminal, page long lists through less. Pass --no-pager, or set PAGER=cat, to print one page as before."
  ),
  Flag.withDefault(true)
)

const isToolName = (name: string): name is ToolName =>
  Object.hasOwn(Tools.tools, name)

const entryFor = (tool: Tool.Any) => {
  const name = tool.name
  if (!isToolName(name)) return []
  return Option.match(Context.getOption(tool.annotations, ToolCli), {
    onNone: () => [],
    onSome: (cli) => {
      const entry: CatalogEntry = {
        name,
        command: cli.command,
        args: cli.args ?? [],
        fields: fieldsOf(tool),
        summary: quotedCommandText(cli.summary),
        description: quotedCommandText(tool.description ?? "")
      }
      return [entry]
    }
  })
}

export const catalogEntries: ReadonlyArray<CatalogEntry> = Object.values(
  Tools.tools
).flatMap(entryFor)

const flagPath = (message: string) =>
  message.replace(
    /\n\s+at \["(\w+)"\](.*)$/s,
    (_, field: string, rest: string) => ` for --${flagName(field)}${rest}`
  )

export const commandFor = (entry: CatalogEntry) => {
  const name = entry.command[entry.command.length - 1] ?? entry.name
  const decodeInput = Schema.decodeUnknownEffect(
    Tools.tools[entry.name].parametersSchema
  )
  const layout = [
    "search_tickets",
    "list_comments",
    "list_ticket_activity",
    "list_inbox"
  ].includes(entry.name)
    ? "details"
    : "table"
  const shaping = shapings[entry.name]
  const inputFields = entry.fields.filter(
    (field) => !shaping?.hides?.includes(field.name)
  )
  const fields = inputFields.filter((field) => !SCOPE_FIELDS.has(field.name))
  const paginated = fields.some((field) => field.name === "cursor")
  const params: Record<string, CommandParam> = {}
  if (paginated) {
    params["all"] = allFlag
    params["pager"] = pagerFlag
  }
  Object.assign(params, shaping?.flags)
  for (const arg of entry.args) {
    const field = fields.find((candidate) => candidate.name === arg)
    if (field !== undefined) params[field.name] = argumentFor(field)
  }
  for (const field of fields) {
    if (!entry.args.includes(field.name)) params[field.name] = flagFor(field)
  }
  return Command.make(name, params, (raw) =>
    Effect.gen(function* () {
      const flags = yield* root
      const server = yield* currentServer
      const scope = yield* resolveScope(
        server,
        entry.fields,
        shaping?.project?.(raw)
      )
      const input = {
        ...(yield* toolInput(inputFields, raw, {
          orgSlug: Option.map(scope.org, (org) => org.value),
          projectSlug: Option.map(scope.project, (project) => project.value)
        })),
        ...shaping?.build?.(raw)
      }
      yield* decodeInput(input).pipe(
        Effect.mapError((error) => usage(flagPath(error.message)))
      )
      const firstCursor = input["cursor"]
      const people = new Map<
        string,
        (typeof TicketActivityPage.Encoded)["people"][number]
      >()
      let firstPage: typeof UnknownPage.Type | undefined
      const page = (cursor: string | undefined) => {
        const pageInput = { limit: 200, ...input, cursor }
        return entry.name === "list_ticket_activity"
          ? callToolAs(server, entry.name, pageInput, decodeActivityPage).pipe(
              Effect.tap((page) =>
                Effect.sync(() => {
                  for (const person of page.people)
                    people.set(person.id, person)
                })
              )
            )
          : callToolAs(server, entry.name, pageInput, decodeUnknownPage).pipe(
              Effect.tap((found) =>
                Effect.sync(() => {
                  firstPage ??= found
                })
              ),
              Effect.map((found) =>
                entry.name === "list_inbox" && !flags.json
                  ? { ...found, items: found.items.map(presentInboxEntry) }
                  : found
              )
            )
      }
      if (
        paginated &&
        !flags.json &&
        raw["all"] !== true &&
        raw["pager"] !== false &&
        firstCursor === undefined &&
        input["limit"] === undefined &&
        pagingEnabled(process.env) &&
        stdoutTerminal().fancy
      ) {
        return yield* pagedList(
          page,
          entry.name === "list_ticket_activity" ? "changes" : entry.command[0],
          layout
        ).pipe(explainDefault(scope))
      }
      const everyPage = Effect.map(
        allPages(
          page,
          Predicate.isString(firstCursor) ? firstCursor : undefined
        ),
        (items) =>
          entry.name === "list_ticket_activity"
            ? { items, nextCursor: null, people: [...people.values()] }
            : { ...firstPage, items, nextCursor: null }
      )
      if (entry.name === "get_ticket_description_revision" && !flags.json) {
        const revision = yield* callToolAs(
          server,
          entry.name,
          input,
          decodeDescriptionRevision
        ).pipe(explainDefault(scope))
        return yield* Console.log(formatDescriptionRevision(revision))
      }
      const single = flags.json
        ? callTool(server, entry.name, input)
        : entry.name === "list_ticket_description_history"
          ? Effect.map(
              callToolAs(server, entry.name, input, decodeDescriptionHistory),
              presentDescriptionHistory
            )
          : callTool(server, entry.name, input)
      const result =
        raw["all"] === true
          ? yield* everyPage.pipe(explainDefault(scope))
          : entry.name === "list_inbox"
            ? yield* page(
                Predicate.isString(firstCursor) ? firstCursor : undefined
              ).pipe(explainDefault(scope))
            : yield* single.pipe(explainDefault(scope))
      return yield* printResult(
        flags.json ? result : (shaping?.present?.(result) ?? result),
        flags.json,
        layout
      )
    })
  ).pipe(
    Command.withDescription(entry.description),
    Command.withShortDescription(entry.summary)
  )
}
