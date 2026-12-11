type Repository = Readonly<{ owner: string; name: string }>

export const githubRepositoryKey = (repository: Repository) =>
  `github.com/${repository.owner}/${repository.name}`.toLowerCase()

export const repositoryMatches = <
  Project extends Readonly<{ repository: string | null }>
>(
  repositories: ReadonlyArray<Repository>,
  t3Projects: ReadonlyArray<Project>
) => {
  const keys = new Set(repositories.map(githubRepositoryKey))
  return t3Projects.filter(
    (project) =>
      project.repository !== null && keys.has(project.repository.toLowerCase())
  )
}

export const suggestT3Project = <
  Project extends Readonly<{ environmentId: string; repository: string | null }>
>(
  repositories: ReadonlyArray<Repository>,
  t3Projects: ReadonlyArray<Project>,
  connectedEnvironmentId: string | null
) => {
  const matches = repositoryMatches(repositories, t3Projects)
  const candidates =
    matches.length > 1
      ? matches.filter(
          (project) => project.environmentId === connectedEnvironmentId
        )
      : matches
  return candidates.length === 1 ? (candidates[0] ?? null) : null
}
