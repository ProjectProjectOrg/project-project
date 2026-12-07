import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  BANNER_PLACEHOLDER_MAX_LENGTH,
  CreatableProjectKey,
  Project,
  ProjectIconImage,
  ProjectKey,
  UpdateProjectInput
} from "./Project"

const isoDate = "2026-05-18T00:00:00.000Z"

const decodeCreatable = Schema.decodeUnknownExit(CreatableProjectKey)
const decodeProjectKey = Schema.decodeUnknownExit(ProjectKey)

describe("ProjectKey", () => {
  it("accepts the legacy T key", () => {
    expect(decodeProjectKey("T")._tag).toBe("Success")
  })

  it("accepts uppercase alphanumeric keys that start with a letter", () => {
    expect(decodeCreatable("FOO")._tag).toBe("Success")
    expect(decodeCreatable("A1B2")._tag).toBe("Success")
    expect(decodeCreatable("ABCDEFGHIJ")._tag).toBe("Success")
  })

  it("rejects invalid keys for new projects", () => {
    for (const value of ["T", "foo", "1FOO", "A-1", "ABCDEFGHIJK"]) {
      expect(decodeCreatable(value)._tag).toBe("Failure")
    }
  })
})

describe("Project with identity", () => {
  const decode = Schema.decodeUnknownExit(Project)
  const base = {
    banner: null,
    iconImage: null,
    org: "demo",
    slug: "demo",
    key: "T",
    name: "Demo",
    createdBy: "user-1",
    createdAt: isoDate,
    icon: "🚀",
    color: "#abcdef"
  }

  it("validates color as 6-digit hex", () => {
    expect(decode({ ...base, color: "not-hex" })._tag).toBe("Failure")
    expect(decode({ ...base, color: "#ABC" })._tag).toBe("Failure")
    expect(decode({ ...base, color: "#ABCDEF" })._tag).toBe("Success")
  })
})

describe("project banner input", () => {
  const decode = Schema.decodeUnknownExit(UpdateProjectInput)
  const banner = {
    type: "preset",
    preset: "sunset",
    crop: { x: 0.5, y: 0.65, zoom: 1 },
    placeholder: null
  }

  it("rejects unknown presets and arbitrary remote images", () => {
    expect(decode({ banner: { ...banner, preset: "unknown" } })._tag).toBe(
      "Failure"
    )
    expect(
      decode({
        banner: {
          type: "url",
          url: "https://example.com/photo.png",
          crop: banner.crop
        }
      })._tag
    ).toBe("Failure")
  })

  it("bounds crop coordinates and rejects invalid zoom", () => {
    for (const crop of [
      { x: -0.1 },
      { y: 1.1 },
      { zoom: 0 },
      { zoom: 4.1 },
      { zoom: Infinity },
      { x: NaN }
    ]) {
      expect(
        decode({ banner: { ...banner, crop: { ...banner.crop, ...crop } } })
          ._tag
      ).toBe("Failure")
    }
  })

  it("accepts attachment IDs but rejects malformed references", () => {
    const attachment = {
      type: "attachment",
      attachmentId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      crop: banner.crop,
      placeholder: null
    }
    expect(decode({ banner: attachment })._tag).toBe("Success")
    expect(
      decode({ banner: { ...attachment, attachmentId: "../other" } })._tag
    ).toBe("Failure")
  })

  it("accepts an inline webp placeholder and rejects other payloads", () => {
    const withPlaceholder = (placeholder: string) =>
      decode({ banner: { ...banner, placeholder } })._tag
    expect(withPlaceholder("data:image/webp;base64,UklGRhoAAABXRUJQ")).toBe(
      "Success"
    )
    expect(withPlaceholder("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "Failure"
    )
    expect(withPlaceholder("https://example.com/tiny.webp")).toBe("Failure")
    expect(
      withPlaceholder(
        `data:image/webp;base64,${"A".repeat(BANNER_PLACEHOLDER_MAX_LENGTH)}`
      )
    ).toBe("Failure")
  })
})

describe("ProjectIconImage", () => {
  const decode = Schema.decodeUnknownSync(ProjectIconImage)

  it("rejects a tolerance above 160", () => {
    expect(() =>
      decode({
        type: "sticker",
        sourceAttachmentId: "01JBQ8Z3X4Y5W6V7T8S9R0Q1M2",
        renderedAttachmentId: "01JBQ8Z3X4Y5W6V7T8S9R0Q1M3",
        cutoutTolerance: 161,
        crop: { x: 0.5, y: 0.5, zoom: 1 }
      })
    ).toThrow()
  })
})
