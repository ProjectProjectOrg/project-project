import { useAtomSet, useAtomValue } from "@effect/atom-react"
import type { EditorPreference } from "@pp/shared"
import { Select, SelectTrigger } from "@pp/ui/select"
import * as Result from "effect/reactivity/AsyncResult"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsGroup } from "@/components/shell/settings/SettingsGroup"
import {
  SettingsRow,
  SettingsSection
} from "@/components/shell/settings/SettingsSection"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { SettingsSegmented } from "@/components/shell/settings/SettingsTextField"
import { me, updateEditorPreference } from "@/features/auth/atoms/auth"
import { ChipColorsSettings } from "@/features/profile/components/ChipColorsSettings"
import { EDITOR_OPTIONS } from "@/features/profile/lib/editorOptions"
import { THEME_ITEMS, useTheme } from "@/hooks/useTheme"
import { m } from "@/paraglide/messages"

function editorHint(preference: EditorPreference) {
  switch (preference) {
    case "github_dev":
      return m.profile_editor_hint_github_dev()
    case "vscode":
      return m.profile_editor_hint_vscode()
    case "cursor":
      return m.profile_editor_hint_cursor()
    case "jetbrains":
      return m.profile_editor_hint_jetbrains()
    case "github":
    default:
      return m.profile_editor_hint_github()
  }
}

export function Preferences() {
  const viewer = useAtomValue(me())
  return (
    <AsyncView
      result={viewer}
      contained
      onInitial={() => <SettingsSkeleton />}
      onSuccess={({ value }) => (
        <>
          <EditorPreferenceRow preference={value.settings.editorPreference} />
          <ChipColorsSettings selected={value.settings.chipColors} />
        </>
      )}
    />
  )
}

function EditorPreferenceRow({
  preference
}: Readonly<{ preference: EditorPreference }>) {
  const update = useAtomSet(updateEditorPreference)
  const updateState = useAtomValue(updateEditorPreference)
  const selected = preference

  function choose(next: EditorPreference) {
    if (next === selected) return
    update(next)
  }

  return (
    <SettingsSection>
      <SettingsGroup>
        <ThemeRow />
        <SettingsRow
          label={m.profile_editor_title()}
          description={editorHint(selected)}
          error={
            Result.isFailure(updateState)
              ? m.profile_editor_update_error()
              : null
          }
        >
          <Select
            value={selected}
            onValueChange={choose}
            items={EDITOR_OPTIONS.map(({ key, label }) => ({
              value: key,
              label: label()
            }))}
          >
            <SelectTrigger
              aria-label={m.profile_editor_title()}
              data-pending={updateState.waiting || undefined}
            />
          </Select>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  )
}

function ThemeRow() {
  const { preference, setPreference } = useTheme()
  return (
    <SettingsRow label={m.theme_switcher_aria_label()}>
      <SettingsSegmented
        items={THEME_ITEMS}
        value={preference}
        onValueChange={(next) => setPreference(next)}
      />
    </SettingsRow>
  )
}
