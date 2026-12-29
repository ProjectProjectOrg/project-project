export const parentPath = (docPath: string) => {
  const slash = docPath.lastIndexOf("/")
  return slash === -1 ? null : docPath.slice(0, slash)
}

export const renamedUnder = (docPath: string, from: string, to: string) =>
  `${to}${docPath.slice(from.length)}`

export const docTitleFromName = (name: string) => {
  const words = name.replace(/[-_]+/g, " ").trim().slice(0, 200).trim()
  return words === ""
    ? "Untitled"
    : `${words[0].toUpperCase()}${words.slice(1)}`
}
