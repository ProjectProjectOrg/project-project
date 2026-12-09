export const parentFolder = (path: string) => {
  const slash = path.lastIndexOf("/")
  return slash === -1 ? null : path.slice(0, slash)
}

export const ancestorFolders = (path: string) =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, index, names) => names.slice(0, index + 1).join("/"))

export const isWithin = (path: string, folder: string) =>
  path.toLowerCase().startsWith(`${folder.toLowerCase()}/`)
