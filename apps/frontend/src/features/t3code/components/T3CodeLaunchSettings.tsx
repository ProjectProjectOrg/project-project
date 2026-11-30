import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  T3CodeTemplateInvalid,
  type T3CodeLaunchSettings as LaunchSettings,
  runtimeModeWithin,
  type T3CodeRuntimeMode,
  type UpdateT3CodeLaunchSettingsInput
} from "@pp/shared"
import { Select, SelectTrigger } from "@pp/ui/select"
import * as Cause from "effect/Cause"
import * as Option from "effect/Option"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsGroup } from "@/components/shell/settings/SettingsGroup"
import {
  SettingsRow,
  SettingsSection
} from "@/components/shell/settings/SettingsSection"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { SettingsSegmented } from "@/components/shell/settings/SettingsTextField"
import {
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest,
  t3codeLaunchSettingsAtom,
  t3codeLaunchSettingsRequest,
  updateT3CodeLaunchSettingsAtom
} from "@/features/t3code/atoms/t3code"
import { RUNTIME_LABELS } from "@/features/t3code/lib/access"
import {
  allowedRuntimeModes,
  keptRuntimeMode
} from "@/features/t3code/lib/launchOptions"
import { m } from "@/paraglide/messages"

import { ModelCombobox } from "./ModelCombobox"
import { PromptSettingsRow } from "./PromptSettingsRow"

/** The select value standing for "use the default". */
const DEFAULT = "default"

const RUNTIME_DESCRIPTIONS = {
  "approval-required": m.t3code_launch_runtime_approval_required_description,
  "auto-accept-edits": m.t3code_launch_runtime_auto_accept_edits_description,
  auto: m.t3code_launch_runtime_auto_description,
  "full-access": m.t3code_launch_runtime_full_access_description
} satisfies Record<T3CodeRuntimeMode, () => string>

const RUNTIME_MODES = Object.keys(RUNTIME_LABELS).filter(
  (mode): mode is T3CodeRuntimeMode => mode in RUNTIME_LABELS
)

const isTemplateInvalid = Schema.is(T3CodeTemplateInvalid)

/** The launch settings and a save that keeps what isn't patched. */
function useLaunchSave(settings: LaunchSettings) {
  const update = useAtomSet(
    updateT3CodeLaunchSettingsAtom(t3codeLaunchSettingsRequest()),
    { mode: "promiseExit" }
  )
  return (patch: Partial<UpdateT3CodeLaunchSettingsInput>) =>
    update({
      promptTemplate: settings.promptTemplate,
      modelSelection: settings.modelSelection,
      runtimeMode: settings.runtimeMode,
      workspace: settings.workspace,
      ...patch
    })
}

/**
 * How the member's tickets start, in two sections: the prompt, then how
 * the thread runs (model and effort, permissions, working copy).
 */
export function T3CodeLaunchSettings() {
  const settings = useAtomValue(
    t3codeLaunchSettingsAtom(t3codeLaunchSettingsRequest())
  )
  return (
    <>
      <SettingsSection
        title={m.t3code_launch_title()}
        description={m.t3code_launch_description()}
      >
        <AsyncView
          result={settings}
          contained
          onInitial={() => <SettingsSkeleton rows={1} />}
          onSuccess={({ value }) => <PromptRows settings={value} />}
        />
      </SettingsSection>
      <SettingsSection
        title={m.t3code_run_title()}
        description={m.t3code_run_description()}
      >
        <AsyncView
          result={settings}
          contained
          onInitial={() => <SettingsSkeleton rows={3} />}
          onSuccess={({ value }) => <LaunchRows settings={value} />}
        />
      </SettingsSection>
    </>
  )
}

function PromptRows({ settings }: Readonly<{ settings: LaunchSettings }>) {
  const save = useLaunchSave(settings)
  return (
    <SettingsGroup>
      <PromptSettingsRow settings={settings} save={save} />
    </SettingsGroup>
  )
}

function LaunchRows({ settings }: Readonly<{ settings: LaunchSettings }>) {
  const capabilities = useAtomValue(
    t3codeCapabilitiesAtom(t3codeCapabilitiesRequest())
  )
  const updateState = useAtomValue(
    updateT3CodeLaunchSettingsAtom(t3codeLaunchSettingsRequest())
  )
  const available = Result.isSuccess(capabilities) ? capabilities.value : null
  const save = useLaunchSave(settings)
  // What the member approved ProjectProject for; threads run at most at it.
  const approved = available?.approvedRuntimeMode ?? null
  const chosen = settings.runtimeMode
  const aboveApproval =
    chosen !== null && approved !== null && !runtimeModeWithin(chosen, approved)
  const saveFailed =
    Result.isFailure(updateState) &&
    !Option.exists(Cause.findErrorOption(updateState.cause), isTemplateInvalid)

  return (
    <SettingsGroup>
      <SettingsRow
        label={m.t3code_launch_model_label()}
        description={m.t3code_launch_model_description()}
        error={
          Result.isFailure(capabilities)
            ? m.t3code_launch_models_error()
            : saveFailed
              ? m.t3code_launch_error()
              : null
        }
      >
        <ModelCombobox
          selection={settings.modelSelection}
          capabilities={available}
          onChange={(modelSelection) =>
            void save({
              modelSelection,
              runtimeMode: keptRuntimeMode(
                available,
                modelSelection,
                settings.runtimeMode
              )
            })
          }
        />
      </SettingsRow>
      <SettingsRow
        label={m.t3code_launch_runtime_label()}
        description={m.t3code_launch_runtime_description()}
        error={
          aboveApproval
            ? m.t3code_launch_runtime_above_approval_saved({
                mode: RUNTIME_LABELS[chosen](),
                approved: RUNTIME_LABELS[approved]()
              })
            : null
        }
      >
        <Select
          value={settings.runtimeMode ?? DEFAULT}
          onValueChange={(value) =>
            void save({
              runtimeMode: RUNTIME_MODES.find((mode) => mode === value) ?? null
            })
          }
          items={[
            {
              value: DEFAULT,
              label:
                approved === null
                  ? m.t3code_launch_runtime_default()
                  : m.t3code_launch_runtime_default_with({
                      mode: RUNTIME_LABELS[approved]()
                    }),
              description: m.t3code_launch_runtime_default_description()
            },
            ...allowedRuntimeModes(
              available,
              settings.modelSelection,
              RUNTIME_MODES
            ).map((mode) =>
              runtimeModeWithin(mode, approved)
                ? {
                    value: mode,
                    label: RUNTIME_LABELS[mode](),
                    description: RUNTIME_DESCRIPTIONS[mode]()
                  }
                : {
                    value: mode,
                    label: RUNTIME_LABELS[mode](),
                    description: m.t3code_launch_runtime_above_approval(),
                    disabled: true
                  }
            )
          ]}
        >
          <SelectTrigger aria-label={m.t3code_launch_runtime_label()} />
        </Select>
      </SettingsRow>
      <SettingsRow
        label={m.t3code_launch_workspace_label()}
        description={m.t3code_launch_workspace_description()}
      >
        <SettingsSegmented
          items={[
            {
              key: "worktree",
              label: m.t3code_launch_workspace_worktree()
            },
            { key: "root", label: m.t3code_launch_workspace_root() }
          ]}
          value={settings.workspace}
          waiting={updateState.waiting}
          onValueChange={(workspace) => {
            if (workspace !== settings.workspace) void save({ workspace })
          }}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}
