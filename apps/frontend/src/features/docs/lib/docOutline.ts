import { $isHeadingNode } from "@lexical/rich-text"
import { $getRoot, type LexicalEditor } from "lexical"

export type OutlineHeading = Readonly<{
  key: string
  text: string
  depth: number
}>

const LEVELS = new Map([
  ["h1", 1],
  ["h2", 2],
  ["h3", 3]
])

// The doc's headings down to h3, indented from its largest one: a doc that
// starts at h2 doesn't open one step in.
export function $docOutline() {
  const found = $getRoot()
    .getChildren()
    .flatMap((node) => {
      if (!$isHeadingNode(node)) return []
      const level = LEVELS.get(node.getTag())
      const text = node.getTextContent().trim()
      return level === undefined || text === ""
        ? []
        : [{ key: node.getKey(), text, level }]
    })
  const top = Math.min(...found.map((heading) => heading.level))
  return found.map(
    ({ key, text, level }) =>
      ({ key, text, depth: level - top }) satisfies OutlineHeading
  )
}

// The heading whose section is being read: the last one at or above
// `line` (a height in the viewport), or none before the first.
export const activeHeading = (
  tops: ReadonlyArray<Readonly<{ key: string; top: number }>>,
  line: number
) => tops.findLast((heading) => heading.top <= line)?.key ?? null

// The outline as it stands, the same array while it doesn't change, for
// useSyncExternalStore.
const last = new WeakMap<
  LexicalEditor,
  Readonly<{ signature: string; outline: ReadonlyArray<OutlineHeading> }>
>()
export function editorOutline(editor: LexicalEditor) {
  const outline = editor.getEditorState().read($docOutline)
  const signature = JSON.stringify(outline)
  const previous = last.get(editor)
  if (previous?.signature === signature) return previous.outline
  last.set(editor, { signature, outline })
  return outline
}
