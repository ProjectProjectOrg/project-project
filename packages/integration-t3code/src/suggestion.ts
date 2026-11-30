export const githubRepositoryKey = (
  repository: Readonly<{ owner: string; name: string }>
) => `github.com/${repository.owner}/${repository.name}`.toLowerCase()

export const suggestT3Project = (
  repositories: ReadonlyArray<Readonly<{ owner: string; name: string }>>,
  t3Projects: ReadonlyArray<Readonly<{ id: string; repository: string | null }>>
) => {
  const keys = new Set(repositories.map(githubRepositoryKey))
  const matches = t3Projects.filter(
    (project) =>
      project.repository !== null && keys.has(project.repository.toLowerCase())
  )
  return matches.length === 1 ? (matches[0]?.id ?? null) : null
}
