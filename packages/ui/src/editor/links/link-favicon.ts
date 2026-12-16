import type { LinkPreview } from "@pp/shared"

/*
 * A link's favicon, painted onto the link itself (prose.css draws it from
 * the data attributes and --link-favicon), and the preview a link shows:
 * its page title and favicon. The app loads previews (EditorServices
 * LinkPreview); these are how they look.
 */

export type LinkFavicon = Readonly<
  | { kind: "pending" }
  | {
      kind: "image"
      src: string
      cached: boolean
      rendering: LinkPreview["faviconRendering"]
    }
  | { kind: "fallback"; cached: boolean }
>

export type LinkPreviewView = Readonly<{
  title: string | null
  favicon: LinkFavicon
}>

const setData = (element: HTMLElement, key: string, value: string) => {
  if (element.dataset[key] !== value) element.dataset[key] = value
}

export const paintLinkFavicon = (
  element: HTMLElement,
  favicon: LinkFavicon,
  animate = favicon.kind !== "pending" && !favicon.cached
) => {
  setData(element, "linkFavicon", favicon.kind)
  setData(
    element,
    "linkFaviconRendering",
    favicon.kind === "image" ? favicon.rendering : "original"
  )
  setData(element, "linkFaviconAnimate", String(animate))
  const image =
    favicon.kind === "image" ? `url(${JSON.stringify(favicon.src)})` : ""
  if (element.style.getPropertyValue("--link-favicon") === image) return
  if (image === "") element.style.removeProperty("--link-favicon")
  else element.style.setProperty("--link-favicon", image)
}
