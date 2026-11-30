import type {
  T3CodeCapabilities,
  T3CodeModelSelection,
  T3CodeProjectChoice
} from "@pp/shared"

const SEPARATOR = "\u0000"

/** One select value per model, unique across providers. */
export const modelKey = (instanceId: string, model: string) =>
  `${instanceId}${SEPARATOR}${model}`

/**
 * The models to pick from, one group per provider, favorites first and in
 * T3 Code's order otherwise.
 */
export const modelGroups = (capabilities: T3CodeCapabilities) =>
  capabilities.providers.map((provider) => ({
    instanceId: provider.instanceId,
    name: provider.name,
    models: provider.models
      .map((model, index) => ({ model, index }))
      .toSorted(
        (a, b) =>
          Number(b.model.favorite) - Number(a.model.favorite) ||
          a.index - b.index
      )
      .map(({ model }) => ({
        value: modelKey(provider.instanceId, model.id),
        label: model.label ?? model.id,
        favorite: model.favorite
      }))
  }))

/** How a chosen model reads on its own: "Claude Opus 5.5 · Personal". */
/** The model as T3 Code names it, or its id when T3 Code didn't say. */
export const modelName = (
  capabilities: T3CodeCapabilities | null,
  selection: Pick<T3CodeModelSelection, "instanceId" | "model">
) => {
  const provider = capabilities?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId
  )
  const model = provider?.models.find((m) => m.id === selection.model)
  return model?.label ?? selection.model
}

export const modelLabel = (
  capabilities: T3CodeCapabilities | null,
  selection: Pick<T3CodeModelSelection, "instanceId" | "model">
) => {
  const provider = capabilities?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId
  )
  const name = modelName(capabilities, selection)
  return provider === undefined ? name : `${name} · ${provider.name}`
}

/**
 * The permission modes the chosen model's provider supports; every mode
 * when it supports all, or before one is chosen.
 */
export const allowedRuntimeModes = <Mode extends string>(
  capabilities: T3CodeCapabilities | null,
  selection: T3CodeModelSelection | null,
  all: ReadonlyArray<Mode>
) => {
  const supported =
    selection === null
      ? null
      : (capabilities?.providers.find(
          (provider) => provider.instanceId === selection.instanceId
        )?.runtimeModes ?? null)
  return supported === null
    ? all
    : all.filter((mode) => supported.some((one) => one === mode))
}

export const keptRuntimeMode = <Mode extends string>(
  capabilities: T3CodeCapabilities | null,
  selection: T3CodeModelSelection | null,
  mode: Mode | null
) =>
  mode !== null &&
  allowedRuntimeModes(capabilities, selection, [mode]).includes(mode)
    ? mode
    : null

const findModel = (
  capabilities: T3CodeCapabilities,
  selection: Pick<T3CodeModelSelection, "instanceId" | "model">
) =>
  capabilities.providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((model) => model.id === selection.model) ?? null

/** The model a select value names, with no options chosen yet. */
export const selectionFor = (capabilities: T3CodeCapabilities, key: string) => {
  const [instanceId = "", model = ""] = key.split(SEPARATOR)
  return findModel(capabilities, { instanceId, model }) === null
    ? null
    : ({ instanceId, model, options: {} } satisfies T3CodeModelSelection)
}

/**
 * The model's effort option, whatever the provider calls it
 * (`reasoningEffort`, `effort`). Other options keep T3 Code's defaults.
 */
export const effortOption = (
  capabilities: T3CodeCapabilities,
  selection: T3CodeModelSelection | null
) => {
  if (selection === null) return null
  return (
    findModel(capabilities, selection)?.options.find((option) =>
      /effort/i.test(option.id)
    ) ?? null
  )
}

export const chosenEffort = (
  capabilities: T3CodeCapabilities,
  selection: T3CodeModelSelection | null
) => {
  const option = effortOption(capabilities, selection)
  return option === null || selection === null
    ? null
    : (selection.options[option.id] ?? option.default)
}

export const selectionAt = (
  capabilities: T3CodeCapabilities,
  current: T3CodeModelSelection | null,
  key: string,
  effort: string | null
) => {
  if (key === DEFAULT_MODEL_ROW) return null
  const same =
    current !== null && modelKey(current.instanceId, current.model) === key
  const base = same ? current : selectionFor(capabilities, key)
  if (base === null) return null
  const option = effortOption(capabilities, base)
  if (option === null) return base
  const rest = Object.fromEntries(
    Object.entries(base.options).filter(([id]) => id !== option.id)
  )
  return {
    ...base,
    options:
      effort === null || effort === option.default
        ? rest
        : { ...rest, [option.id]: effort }
  }
}

/**
 * The T3 Code project a ProjectProject project's tickets start in: the
 * member's choice, else the one matching its repository, else none yet.
 */
export const effectiveT3Project = (choice: T3CodeProjectChoice) => {
  if (choice.t3ProjectId !== null) {
    return { id: choice.t3ProjectId, source: "chosen" as const }
  }
  if (choice.suggestedT3ProjectId !== null) {
    return { id: choice.suggestedT3ProjectId, source: "suggested" as const }
  }
  return null
}

/** The model picker's tabs: everything, then one per provider, with counts. */
export const modelTabs = (
  capabilities: T3CodeCapabilities,
  allLabel: string
) => [
  {
    value: "all",
    label: allLabel,
    count: capabilities.providers.reduce(
      (total, provider) => total + provider.models.length,
      0
    )
  },
  ...capabilities.providers.map((provider) => ({
    value: provider.instanceId,
    label: provider.name,
    count: provider.models.length
  }))
]

export const DEFAULT_MODEL_ROW = "default"

/**
 * The picker's rows for a tab and a search: models grouped by provider,
 * favorites first, matched on name or provider; "T3 Code's default" heads
 * the All tab.
 */
export const modelRows = (
  capabilities: T3CodeCapabilities,
  tab: string,
  query: string,
  defaultLabel: string
) => {
  const needle = query.trim().toLowerCase()
  const matches = (text: string) => text.toLowerCase().includes(needle)
  const models = modelGroups(capabilities)
    .filter((group) => tab === "all" || group.instanceId === tab)
    .flatMap((group) =>
      group.models
        .filter((model) => matches(model.label) || matches(group.name))
        .map((model) => ({
          value: model.value,
          label: model.label,
          group: group.name
        }))
    )
  const showDefault = tab === "all" && matches(defaultLabel)
  return showDefault
    ? [{ value: DEFAULT_MODEL_ROW, label: defaultLabel }, ...models]
    : models
}

/** The tab `by` places from `current`, wrapping around. */
export const stepTab = (
  tabs: ReadonlyArray<{ value: string }>,
  current: string,
  by: 1 | -1
) => {
  const at = tabs.findIndex((tab) => tab.value === current)
  return tabs[(at + by + tabs.length) % tabs.length]?.value ?? current
}

const comparable = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]/g, "")

/**
 * The repository to show beside a T3 Code project, as "owner/name"; none
 * when there is none or its name is the project's title again.
 */
export const repositoryDetail = (title: string, repository: string | null) => {
  if (repository === null) return undefined
  const path = repository.replace(/^github\.com\//, "")
  const name = path.split("/").at(-1) ?? path
  return comparable(name) === comparable(title) ? undefined : path
}
