import * as Match from "effect/Match"

import {
  previewLines,
  type PreviewPart
} from "@/features/t3code/lib/promptParts"
import { samplePromptValues } from "@/features/t3code/lib/promptSample"
import { m } from "@/paraglide/messages"

import { SKILL_CLASS } from "./prompt-editor/SkillNode"

const textLength = (item: PreviewPart | ReadonlyArray<PreviewPart>) =>
  "text" in item
    ? item.text.length
    : item.reduce((total, part) => total + part.text.length, 0) + 1

/** Each item with where it starts in the text, a key that follows the text. */
const withOffsets = <Item extends PreviewPart | ReadonlyArray<PreviewPart>>(
  items: ReadonlyArray<Item>
) => {
  let at = 0
  return items.map((item) => {
    const entry = { at, item }
    at += textLength(item)
    return entry
  })
}

/**
 * The prompt filled in for an example ticket, read like the message T3
 * Code gets: what came from a field is in full ink and the template's own
 * words are muted, so it's clear which parts change per ticket. Skills
 * look as they do in the editor.
 */
export function PromptPreview({ template }: Readonly<{ template: string }>) {
  const lines = previewLines(template, samplePromptValues())
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-caption text-muted-foreground">
        {m.t3code_prompt_preview_caption()}
      </figcaption>
      <div className="rounded-lg border border-border surface-background px-3 py-2 text-caption leading-relaxed break-words text-muted-foreground">
        {withOffsets(lines).map(({ at, item: line }) => (
          <p key={at} className="min-h-[1lh] whitespace-pre-wrap">
            {withOffsets(line).map(({ at: partAt, item: part }) =>
              Match.value(part.kind).pipe(
                Match.when("value", () => (
                  <span key={partAt} className="text-foreground">
                    {part.text}
                  </span>
                )),
                Match.when("skill", () => (
                  <span key={partAt} className={SKILL_CLASS}>
                    {part.text}
                  </span>
                )),
                Match.orElse(() => part.text)
              )
            )}
          </p>
        ))}
      </div>
    </figure>
  )
}
