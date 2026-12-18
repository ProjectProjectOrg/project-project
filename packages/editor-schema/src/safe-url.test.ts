import { describe, expect, it } from "vitest"

import { safeUrl } from "./safe-url"

describe("safeUrl", () => {
  it("keeps relative and web URLs and blanks script and data URLs", () => {
    expect(
      [
        "/docs/a?x=1#b",
        "https://example.com/a:b",
        "mailto:a@b.c",
        "javascript:alert(1)",
        "JavaScript:alert(1)",
        "data:text/html,<script>",
        "vbscript:x"
      ].map(safeUrl)
    ).toEqual([
      "/docs/a?x=1#b",
      "https://example.com/a:b",
      "mailto:a@b.c",
      "",
      "",
      "",
      ""
    ])
  })
})
