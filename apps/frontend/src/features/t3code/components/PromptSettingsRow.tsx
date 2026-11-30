import {
  type T3CodeLaunchSettings as LaunchSettings,
  T3CodeTemplateInvalid,
  type UpdateT3CodeLaunchSettingsInput
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { TextSwap } from "@pp/ui/text-swap"
import * as Cause from "effect/Cause"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { useRef, useState } from "react"

import { SettingsRow } from "@/components/shell/settings/SettingsSection"
import { useSettingsRow } from "@/components/shell/settings/useSettingsRow"
import { textAfterLastSkill } from "@/features/t3code/lib/promptParts"
import { m } from "@/paraglide/messages"

import { PromptEditor } from "./prompt-editor/PromptEditor"
import { PromptPreview } from "./PromptPreview"

const isTemplateInvalid = Schema.is(T3CodeTemplateInvalid)

/**
 * The prompt a member's tickets start with: an editor where fields are
 * chips (typed with `/`), a preview with an example ticket, and save.
 */
export function PromptSettingsRow({
  settings,
  save
}: Readonly<{
  settings: LaunchSettings
  save: (
    patch: Partial<UpdateT3CodeLaunchSettingsInput>
  ) => Promise<Exit.Exit<LaunchSettings, unknown>>
}>) {
  const saved = settings.promptTemplate ?? settings.defaultPromptTemplate
  const [draft, setDraft] = useState(saved)
  const latestDraft = useRef(draft)
  const [unknownFields, setUnknownFields] = useState<ReadonlyArray<string>>([])
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  // Saving shows "Saved" until the next edit.
  const [justSaved, setJustSaved] = useState(false)
  // Outside the editor's remount, so a save keeps the preview open.
  const [previewing, setPreviewing] = useState(false)
  // Saving or resetting reloads the editor with what was stored.
  const [version, setVersion] = useState(0)

  const submit = async (promptTemplate: string | null) => {
    const submitted = latestDraft.current
    setSaving(true)
    const exit = await save({ promptTemplate })
    setSaving(false)
    const invalid = Exit.isFailure(exit)
      ? Option.filter(Cause.findErrorOption(exit.cause), isTemplateInvalid)
      : Option.none()
    setUnknownFields(
      Option.match(invalid, {
        onNone: () => [],
        onSome: (error) => error.placeholders
      })
    )
    setFailed(Exit.isFailure(exit) && Option.isNone(invalid))
    const editedSince =
      promptTemplate !== null && latestDraft.current !== submitted
    if (Exit.isSuccess(exit) && !editedSince) {
      const stored =
        exit.value.promptTemplate ?? exit.value.defaultPromptTemplate
      latestDraft.current = stored
      setDraft(stored)
      // Only Save says "Saved"; going back to the default isn't a save
      // the member pressed.
      setJustSaved(promptTemplate !== null)
      setVersion((current) => current + 1)
    }
  }

  return (
    <SettingsRow
      layout="stacked"
      label={m.t3code_launch_prompt_label()}
      description={m.t3code_launch_prompt_description()}
      error={
        unknownFields.length > 0
          ? m.t3code_launch_prompt_invalid({
              fields: unknownFields.map((field) => `{{${field}}}`).join(", ")
            })
          : failed
            ? m.t3code_launch_error()
            : null
      }
    >
      <PromptBody
        key={version}
        draft={draft}
        saved={saved}
        saving={saving}
        justSaved={justSaved}
        previewing={previewing}
        customized={settings.promptTemplate !== null}
        onPreviewChange={setPreviewing}
        onChange={(template) => {
          latestDraft.current = template
          setDraft(template)
          if (template !== saved) setJustSaved(false)
        }}
        onSave={() => {
          if (!saving && draft !== saved) void submit(draft)
        }}
        onReset={() => void submit(null)}
      />
    </SettingsRow>
  )
}

function PromptBody({
  draft,
  saved,
  saving,
  justSaved,
  previewing,
  customized,
  onPreviewChange,
  onChange,
  onSave,
  onReset
}: Readonly<{
  draft: string
  saved: string
  saving: boolean
  justSaved: boolean
  previewing: boolean
  customized: boolean
  onPreviewChange: (previewing: boolean) => void
  onChange: (template: string) => void
  onSave: () => void
  onReset: () => void
}>) {
  const { labelId, descriptionId } = useSettingsRow()
  const changed = draft !== saved

  return (
    <div className="flex flex-col gap-2">
      <PromptEditor
        variant="settings"
        value={saved}
        onChange={onChange}
        onSubmit={onSave}
        labelledBy={labelId}
        describedBy={descriptionId}
      />
      {textAfterLastSkill(draft) ? (
        <p className="text-caption text-state-warning">
          {m.t3code_prompt_skill_after()}
        </p>
      ) : null}
      {previewing ? <PromptPreview template={draft} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={previewing}
          onClick={() => onPreviewChange(!previewing)}
        >
          {previewing
            ? m.t3code_prompt_preview_hide()
            : m.t3code_prompt_preview()}
        </Button>
        <span className="ml-auto flex items-center gap-2">
          {changed ? (
            <span className="text-caption text-muted-foreground">
              {m.t3code_prompt_unsaved()}
            </span>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="tertiary"
            disabled={saving || !customized}
            onClick={onReset}
          >
            {m.t3code_launch_prompt_reset()}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !changed}
            title={m.t3code_prompt_save_shortcut()}
            onClick={onSave}
          >
            <TextSwap>
              {justSaved && !changed
                ? m.t3code_prompt_saved()
                : m.t3code_launch_prompt_save()}
            </TextSwap>
          </Button>
        </span>
      </div>
    </div>
  )
}
