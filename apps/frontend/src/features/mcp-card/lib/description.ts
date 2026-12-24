import { flattenTicketBlocks } from "@pp/shared"
import * as Data from "effect/Data"

export type DescriptionLine = Data.TaggedEnum<{
  Heading: Readonly<{ text: string }>
  Task: Readonly<{ done: boolean; text: string }>
  Bullet: Readonly<{ text: string }>
  Text: Readonly<{ text: string }>
}>

export const DescriptionLine = Data.taggedEnum<DescriptionLine>()

const HEADING = /^#{1,6}\s+(.*)$/u
const TASK = /^[-*+]\s+\[([ xX])\]\s+(.*)$/u
const BULLET = /^(?:[-*+]|\d+[.)])\s+(.*)$/u
const EMPTY_ITEM = /^(?:[-*+]|\d+[.)])(?:\s+\[[ xX]\])?$/u
const FENCE = /^(`{3,}|~{3,})/u

const inline = (text: string) =>
  text
    .replace(/<!--.*?-->/gu, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/(\*\*|__|~~|`)/gu, "")
    .trim()

const lineOf = (raw: string) => {
  const heading = HEADING.exec(raw)
  if (heading) return DescriptionLine.Heading({ text: inline(heading[1]) })
  const task = TASK.exec(raw)
  if (task)
    return DescriptionLine.Task({
      done: task[1] !== " ",
      text: inline(task[2])
    })
  const bullet = BULLET.exec(raw)
  if (bullet) return DescriptionLine.Bullet({ text: inline(bullet[1]) })
  return DescriptionLine.Text({ text: inline(raw.replace(/^>\s?/u, "")) })
}

export const descriptionLines = (markdown: string) =>
  flattenTicketBlocks(markdown)
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) => line !== "" && !FENCE.test(line) && !EMPTY_ITEM.test(line)
    )
    .map(lineOf)
    .filter((line) => line.text !== "")
