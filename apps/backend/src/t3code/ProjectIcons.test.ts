import { describe, expect, it } from "vitest"

import { iconContentType, parseRepository } from "./ProjectIcons"

describe("iconContentType", () => {
  it("serves image files T3 Code names as favicons", () => {
    expect(iconContentType("public/favicon.svg")).toBe("image/svg+xml")
    expect(iconContentType("app/icon.PNG")).toBe("image/png")
    expect(iconContentType("favicon.ico")).toBe("image/x-icon")
  })

  it("refuses anything else, and paths that leave the repository", () => {
    expect(iconContentType("src/index.ts")).toBeNull()
    expect(iconContentType("build/icon.icns")).toBeNull()
    expect(iconContentType("../secrets/favicon.png")).toBeNull()
    expect(iconContentType("/etc/favicon.png")).toBeNull()
    expect(iconContentType("public//favicon.png")).toBeNull()
    expect(iconContentType("public\\favicon.png")).toBeNull()
  })
})

describe("parseRepository", () => {
  it("reads owner/name and nothing more", () => {
    expect(parseRepository("IGNE-Agency/vite-react-template")).toEqual({
      owner: "IGNE-Agency",
      name: "vite-react-template"
    })
    expect(parseRepository("owner/name/extra")).toBeNull()
    expect(parseRepository("owner")).toBeNull()
  })
})
