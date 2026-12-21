import { $isHeadingNode } from "@lexical/rich-text"
import { mergeRegister } from "@lexical/utils"
import { $getRoot, defineExtension } from "lexical"

import { headingAnchors } from "./heading-anchors"

const scrollTo = (root: HTMLElement, hash: string) => {
  const id = decodeURIComponent(hash.slice(1))
  const target = id === "" ? null : root.ownerDocument.getElementById(id)
  if (target === null || !root.contains(target)) return false
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  target.scrollIntoView({
    behavior: reduced ? "auto" : "smooth",
    block: "start"
  })
  return true
}

// Each top-level heading gets its anchor as its id. A link to one (`#steps`)
// scrolls to it instead of opening the doc again in a new tab, and a doc
// opened at `#steps` scrolls there once its text arrives.
export const HeadingAnchorsExtension = defineExtension({
  name: "@pp/heading-anchors",
  register: (editor) => {
    let arrived = false
    const onClick = (event: MouseEvent) => {
      const root = editor.getRootElement()
      if (root === null || event.button !== 0) return
      if (event.metaKey || event.ctrlKey) return
      if (!(event.target instanceof Element)) return
      const href = event.target.closest("a")?.getAttribute("href")
      if (!href?.startsWith("#") || !scrollTo(root, href)) return
      event.preventDefault()
      event.stopPropagation()
    }
    return mergeRegister(
      editor.registerUpdateListener(({ editorState }) => {
        const anchored = editorState.read(() => {
          const headings = $getRoot().getChildren().filter($isHeadingNode)
          const anchors = headingAnchors(
            headings.map((heading) => heading.getTextContent())
          )
          return headings.map((heading, index) => ({
            key: heading.getKey(),
            anchor: anchors[index]
          }))
        })
        for (const { key, anchor } of anchored) {
          const element = editor.getElementByKey(key)
          if (element !== null && element.id !== anchor) element.id = anchor
        }
        const root = editor.getRootElement()
        if (arrived || root === null) return
        if (editorState.read(() => $getRoot().isEmpty())) return
        arrived = true
        scrollTo(root, window.location.hash)
      }),
      editor.registerRootListener((root, previous) => {
        previous?.removeEventListener("click", onClick, { capture: true })
        root?.addEventListener("click", onClick, { capture: true })
      })
    )
  }
})
