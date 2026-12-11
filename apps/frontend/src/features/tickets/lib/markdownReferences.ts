const FENCE = /^ {0,3}(`{3,}|~{3,})/u
const REF_DEF = /^ {0,3}\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?/u
const REF_USE = /(`+[^`]*`+)|(!?)\[([^\]]+)\](?:\[([^\]]*)\])?(?![([:])/gu

const normalizeLabel = (label: string) =>
  label.trim().replace(/\s+/gu, " ").toLowerCase()

export const collectReferenceDefinitions = (markdown: string) => {
  const refs = new Map<string, string>()
  let fence: string | null = null
  for (const line of markdown.replace(/\r\n?/gu, "\n").split("\n")) {
    const marker = FENCE.exec(line)?.[1]
    if (fence !== null) {
      if (
        marker !== undefined &&
        marker[0] === fence[0] &&
        marker.length >= fence.length &&
        line.trim() === marker
      )
        fence = null
      continue
    }
    if (marker !== undefined) {
      fence = marker
      continue
    }
    const def = REF_DEF.exec(line)
    if (def === null) continue
    const label = normalizeLabel(def[1] ?? "")
    const href = def[2] ?? ""
    if (label !== "" && href !== "" && !refs.has(label)) refs.set(label, href)
  }
  return refs satisfies ReadonlyMap<string, string>
}

export const expandReferences = (
  text: string,
  refs: ReadonlyMap<string, string>
) => {
  if (refs.size === 0 || !text.includes("[")) return text
  return text.replace(
    REF_USE,
    (
      match,
      code: string | undefined,
      bang: string | undefined,
      label: string | undefined,
      ref: string | undefined
    ) => {
      if (code !== undefined || label === undefined) return match
      const key = normalizeLabel(ref === undefined || ref === "" ? label : ref)
      const href = refs.get(key)
      return href === undefined ? match : `${bang ?? ""}[${label}](${href})`
    }
  )
}
