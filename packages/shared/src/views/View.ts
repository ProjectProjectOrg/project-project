import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"

import { BacklogGrouping, TicketFilter, TicketSort } from "../filters/Ticket"
import {
  BlockIcon,
  LIBRARY_KEY_MAX_LENGTH,
  LibraryColor,
  LibraryDescription,
  LibraryName
} from "../library/Library"
import { slugify } from "../slug"
import { TICKET_BLOCK_TYPE_PATTERN } from "../tickets/blocks"

export const VIEW_KEY_MAX_LENGTH = LIBRARY_KEY_MAX_LENGTH

export const ViewKey = Schema.String.pipe(
  Schema.check(Schema.isPattern(TICKET_BLOCK_TYPE_PATTERN)),
  Schema.check(Schema.isMaxLength(VIEW_KEY_MAX_LENGTH)),
  Schema.brand("ViewKey")
)
export type ViewKey = typeof ViewKey.Type

const makeKey = Schema.decodeSync(ViewKey)

// The key a new view named `name` gets: its slug, numbered past the keys
// taken. The server assigns it; the client predicts it for an instant create.
export const freeViewKey = (name: string, taken: ReadonlySet<string>) => {
  const base = slugify(name) || "view"
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`
    const stem = base
      .slice(0, VIEW_KEY_MAX_LENGTH - suffix.length)
      .replace(/-+$/u, "")
    const key = `${stem}${suffix}`
    if (!taken.has(key)) return makeKey(key)
  }
}

export const ViewOrderKey = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z][0-9A-Za-z]*$/u)),
  Schema.check(Schema.isMaxLength(128)),
  Schema.brand("ViewOrderKey")
).annotate({
  description:
    "A fractional index key; shared views sort byte-wise by it in the sidebar."
})
export type ViewOrderKey = typeof ViewOrderKey.Type

export const ViewLayout = Schema.Literals(["list", "board"])
export type ViewLayout = typeof ViewLayout.Type

const querySettings = {
  sort: TicketSort,
  q: Schema.optional(Schema.String)
}

export const BacklogViewSettings = Schema.Struct({
  opens: Schema.Literal("backlog"),
  layout: ViewLayout,
  grouping: BacklogGrouping,
  filter: TicketFilter,
  ...querySettings
})
export type BacklogViewSettings = typeof BacklogViewSettings.Type

export const CurrentSprintViewSettings = Schema.Struct({
  opens: Schema.Literal("current-sprint"),
  layout: ViewLayout,
  filter: Schema.Struct(Struct.omit(TicketFilter.fields, ["groupId"])),
  ...querySettings
})
export type CurrentSprintViewSettings = typeof CurrentSprintViewSettings.Type

export const ViewSettings = Schema.Union([
  BacklogViewSettings,
  CurrentSprintViewSettings
]).annotate({
  description:
    "Where the view opens and how: `backlog` with a layout, grouping, filter and sort, or `current-sprint` (whichever sprint is running when it opens) with a layout, filter and sort."
})
export type ViewSettings = typeof ViewSettings.Type

const withDefault = <S extends Schema.Top>(schema: S, value: S["Type"]) =>
  schema.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(value)))

const detailFields = {
  name: LibraryName,
  icon: withDefault(Schema.NullOr(BlockIcon), null).annotate({
    description: "Shown beside the view's name; null shows its layout."
  }),
  color: withDefault(LibraryColor, null),
  description: withDefault(LibraryDescription, "")
}

export const SharedView = Schema.Struct({
  key: ViewKey,
  orderKey: ViewOrderKey,
  ...detailFields,
  settings: ViewSettings
})
export type SharedView = typeof SharedView.Type

export const ViewDefinition = Schema.Struct({
  ...detailFields,
  settings: ViewSettings
})
export type ViewDefinition = typeof ViewDefinition.Type

export const UpdateViewInput = Schema.Struct({
  name: Schema.optional(LibraryName),
  icon: Schema.optional(Schema.NullOr(BlockIcon)),
  color: Schema.optional(LibraryColor),
  description: Schema.optional(LibraryDescription),
  settings: Schema.optional(ViewSettings)
})
export type UpdateViewInput = typeof UpdateViewInput.Type

export const withViewUpdate = <V extends ViewDefinition>(
  view: V,
  input: UpdateViewInput
) =>
  ({
    ...view,
    name: input.name ?? view.name,
    icon: input.icon === undefined ? view.icon : input.icon,
    color: input.color === undefined ? view.color : input.color,
    description: input.description ?? view.description,
    settings: input.settings ?? view.settings
  }) satisfies V

export const PersonalViewId = Schema.String.pipe(
  Schema.check(Schema.isUUID()),
  Schema.brand("PersonalViewId")
)
export type PersonalViewId = typeof PersonalViewId.Type

// The client picks the id, so the new view can open before the server answers.
export const CreatePersonalViewInput = Schema.Struct({
  id: PersonalViewId,
  ...ViewDefinition.fields
})
export type CreatePersonalViewInput = typeof CreatePersonalViewInput.Type

export const ReorderViewInput = Schema.Struct({ orderKey: ViewOrderKey })
export type ReorderViewInput = typeof ReorderViewInput.Type
