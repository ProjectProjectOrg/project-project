import { $isLinkNode, AutoLinkNode, LinkNode } from "@lexical/link"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { mergeRegister } from "@lexical/utils"
import { $getNodeByKey, type NodeKey, type NodeMutation } from "lexical"
import { useCallback, useLayoutEffect, useRef, useState } from "react"

import { useEditorServices } from "../services"
import { paintLinkFavicon, type LinkFavicon } from "./link-favicon"
import { previewableUrl } from "./link-preview-url"

const PENDING: LinkFavicon = { kind: "pending" }
const SETTLE_MS = 400

export function LinkFaviconsPlugin() {
  const [editor] = useLexicalComposerContext()
  const initialLinks = useRef(new Set<NodeKey>())
  const [links, setLinks] = useState<ReadonlyMap<NodeKey, string>>(
    () => new Map()
  )
  const [favicons, setFavicons] = useState<ReadonlyMap<string, LinkFavicon>>(
    () => new Map()
  )

  useLayoutEffect(() => {
    const pending = new Map<NodeKey, string | null>()
    let timer: number | undefined
    let registered = false
    const flush = () => {
      timer = undefined
      const changes = [...pending]
      pending.clear()
      setLinks((current) => {
        const next = new Map(current)
        for (const [key, url] of changes) {
          if (url === null) next.delete(key)
          else next.set(key, url)
        }
        return next
      })
    }
    const track = (mutations: Map<NodeKey, NodeMutation>) => {
      editor.getEditorState().read(() => {
        for (const [key, mutation] of mutations) {
          const node = mutation === "destroyed" ? null : $getNodeByKey(key)
          if (!registered) initialLinks.current.add(key)
          pending.set(
            key,
            $isLinkNode(node) ? previewableUrl(node.getURL()) : null
          )
        }
      })
      window.clearTimeout(timer)
      if (registered) timer = window.setTimeout(flush, SETTLE_MS)
      else flush()
    }
    const unregister = mergeRegister(
      editor.registerMutationListener(LinkNode, track),
      editor.registerMutationListener(AutoLinkNode, track)
    )
    registered = true
    return () => {
      window.clearTimeout(timer)
      unregister()
    }
  }, [editor])

  useLayoutEffect(() => {
    const paint = (keys: Iterable<NodeKey>) => {
      for (const key of keys) {
        const url = links.get(key)
        const element = url === undefined ? null : editor.getElementByKey(key)
        if (url !== undefined && element !== null) {
          paintLinkFavicon(
            element,
            favicons.get(url) ?? PENDING,
            initialLinks.current.has(key) ? false : undefined
          )
        }
      }
    }
    paint(links.keys())
    return editor.registerUpdateListener(({ dirtyElements }) =>
      paint(dirtyElements.keys())
    )
  }, [editor, links, favicons, initialLinks])

  const report = useCallback((url: string, favicon: LinkFavicon) => {
    setFavicons((current) =>
      current.get(url) === favicon
        ? current
        : new Map(current).set(url, favicon)
    )
  }, [])

  const { LinkPreview } = useEditorServices()
  return [...new Set(links.values())].map((url) => (
    <LinkPreview key={url} url={url}>
      {({ favicon }) => (
        <FaviconSource url={url} favicon={favicon} onResolve={report} />
      )}
    </LinkPreview>
  ))
}

function FaviconSource({
  favicon,
  url,
  onResolve
}: Readonly<{
  url: string
  favicon: LinkFavicon
  onResolve: (url: string, favicon: LinkFavicon) => void
}>) {
  useLayoutEffect(() => onResolve(url, favicon), [url, favicon, onResolve])
  return null
}
