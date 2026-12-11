import {
  offersModel,
  type T3CodeCapabilities,
  type T3CodeModelSelection,
  type T3CodeOrgProjects,
  type T3CodeProjectChoice,
  type T3CodeProjectRef
} from "@pp/shared"

const SEPARATOR = "\u0000"

export const modelKey = (instanceId: string, model: string) =>
  `${instanceId}${SEPARATOR}${model}`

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

export const selectionFor = (capabilities: T3CodeCapabilities, key: string) => {
  const [instanceId = "", model = ""] = key.split(SEPARATOR)
  return findModel(capabilities, { instanceId, model }) === null
    ? null
    : ({ instanceId, model, options: {} } satisfies T3CodeModelSelection)
}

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

export const effectiveT3Project = (choice: T3CodeProjectChoice) => {
  if (choice.chosen !== null) {
    return { project: choice.chosen, source: "chosen" as const }
  }
  if (choice.suggested !== null) {
    return { project: choice.suggested, source: "suggested" as const }
  }
  return null
}

export const t3ProjectKey = (
  project: Pick<T3CodeProjectRef, "environmentId" | "id">
) => `${project.environmentId}${SEPARATOR}${project.id}`

export const environmentOf = (
  view: Pick<T3CodeOrgProjects, "environments">,
  environmentId: string
) =>
  view.environments.find((environment) => environment.id === environmentId) ??
  null

export const t3ProjectsByEnvironment = (
  view: Pick<T3CodeOrgProjects, "environments" | "t3Projects">,
  except: ReadonlyArray<Pick<T3CodeProjectRef, "environmentId" | "id">> = []
) => {
  const excluded = new Set(except.map(t3ProjectKey))
  return view.environments
    .map((environment) => ({
      environment,
      projects: view.t3Projects.filter(
        (project) =>
          project.environmentId === environment.id &&
          !excluded.has(t3ProjectKey(project))
      )
    }))
    .filter((group) => group.projects.length > 0)
}

export const offeredModel = (
  capabilities: T3CodeCapabilities | null,
  selection: T3CodeModelSelection | null
) =>
  selection === null ||
  capabilities === null ||
  offersModel(capabilities, selection)
    ? selection
    : null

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

export const modelRows = (
  capabilities: T3CodeCapabilities,
  tab: string,
  query: string,
  defaultLabel: string | null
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
  return defaultLabel !== null && tab === "all" && matches(defaultLabel)
    ? [{ value: DEFAULT_MODEL_ROW, label: defaultLabel }, ...models]
    : models
}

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

export const repositoryDetail = (title: string, repository: string | null) => {
  if (repository === null) return undefined
  const path = repository.replace(/^github\.com\//, "")
  const name = path.split("/").at(-1) ?? path
  return comparable(name) === comparable(title) ? undefined : path
}
