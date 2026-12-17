// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import { Markdown } from "./markdown"
import { EditorServicesProvider, type EditorServices } from "./services"

const unused = () => {
  throw new Error("not used by this test")
}

const services = {
  navigate: unused,
  MentionSearch: unused,
  mentionHref: { user: unused, ticket: unused },
  renderTicketPreview: unused,
  renderCommentPreview: unused,
  LinkPreview: ({ children }) =>
    children({ title: null, favicon: { kind: "pending" } }),
  AttachmentUpload: unused,
  FigmaLinks: unused,
  openBlockGallery: unused
} satisfies EditorServices

afterEach(cleanup)

it("opens links in a new tab", () => {
  render(
    <EditorServicesProvider services={services}>
      <Markdown>
        {"[external](https://example.com) and [local](/changelog)"}
      </Markdown>
    </EditorServicesProvider>
  )
  for (const name of ["external", "local"]) {
    const link = screen.getByRole("link", { name })
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noreferrer")
  }
})
