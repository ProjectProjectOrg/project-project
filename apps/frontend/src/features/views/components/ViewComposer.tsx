import { useAtomSet } from "@effect/atom-react"
import {
  FALLBACK_BLOCK_ICON,
  type ViewDefinition,
  type ViewSettings
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Composer } from "@pp/ui/composer"
import { Input } from "@pp/ui/input"
import { Popover, PopoverClose, PopoverTrigger } from "@pp/ui/popover"
import { SegmentedTabs } from "@pp/ui/segmented-tabs"
import * as Cause from "effect/Cause"
import * as Exit from "effect/Exit"
import {
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type RefObject
} from "react"

import { IconAndColorField } from "@/features/library/components/DefinitionAside"
import { createPersonalView, pinsRequest } from "@/features/pins/atoms/pins"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { createSharedView, viewsRequest } from "@/features/views/atoms/views"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import { useProjectActor } from "@/hooks/useActor"
import { errorMessage } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export type ViewDetails = Omit<ViewDefinition, "settings">

type Scope = "shared" | "personal"

export const blankViewDetails = {
  name: "",
  icon: FALLBACK_BLOCK_ICON,
  color: null,
  description: ""
} satisfies ViewDetails

type SubmitExit = Exit.Exit<unknown, unknown>

function ViewForm({
  initial,
  scopes,
  submitLabel,
  onSubmit,
  onDone
}: Readonly<{
  initial: ViewDetails
  scopes: ReadonlyArray<Scope>
  submitLabel: string
  onSubmit: (details: ViewDetails, scope: Scope) => Promise<SubmitExit>
  onDone: () => void
}>) {
  const [details, setDetails] = useState(initial)
  const [scope, setScope] = useState<Scope>(scopes[0] ?? "personal")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const name = details.name.trim()
  const canSubmit = name !== "" && !pending
  const patch = (next: Partial<ViewDetails>) => {
    setDetails((current) => ({ ...current, ...next }))
    setError(null)
  }

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!canSubmit) return
    setPending(true)
    void onSubmit(
      { ...details, name, description: details.description.trim() },
      scope
    ).then((exit) => {
      setPending(false)
      if (Exit.isSuccess(exit)) onDone()
      else setError(errorMessage(Cause.squash(exit.cause)))
    })
  }

  const onSubmitShortcut = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col">
      <Composer.Title>
        <Input
          variant="bare"
          autoFocus
          aria-label={m.project_views_name_placeholder()}
          placeholder={m.project_views_name_placeholder()}
          value={details.name}
          maxLength={60}
          onKeyDown={onSubmitShortcut}
          onChange={(event) => patch({ name: event.target.value })}
        />
      </Composer.Title>
      <Composer.Body>
        <Input
          variant="bare"
          aria-label={m.project_views_description_placeholder()}
          placeholder={m.project_views_description_placeholder()}
          value={details.description}
          maxLength={200}
          onKeyDown={onSubmitShortcut}
          onChange={(event) => patch({ description: event.target.value })}
        />
      </Composer.Body>
      <Composer.Error>{error}</Composer.Error>
      <Composer.Tray>
        <Composer.Footer>
          <IconAndColorField
            icon={details.icon}
            color={details.color}
            onIcon={(icon) => patch({ icon })}
            onColor={(color) => patch({ color })}
          />
          {scopes.length > 1 && (
            <SegmentedTabs
              variant="inline"
              aria-label={m.project_views_scope_aria()}
              items={[
                { key: "shared", label: m.project_views_scope_shared() },
                { key: "personal", label: m.project_views_scope_personal() }
              ]}
              value={scope}
              onValueChange={setScope}
            />
          )}
          <Composer.Actions>
            <Button type="button" variant="ghost" size="sm" onClick={onDone}>
              {m.common_cancel_button()}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!canSubmit}
              loading={pending}
            >
              {submitLabel}
            </Button>
          </Composer.Actions>
        </Composer.Footer>
      </Composer.Tray>
    </form>
  )
}

export function CreateViewForm({
  settings,
  initial,
  onDone
}: Readonly<{
  settings: ViewSettings
  initial: ViewDetails
  onDone: () => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const actor = useProjectActor()
  const openView = useOpenView()
  const createShared = useAtomSet(
    createSharedView(viewsRequest(orgSlug, slug)),
    { mode: "promiseExit" }
  )
  const createPersonal = useAtomSet(
    createPersonalView({ req: pinsRequest(orgSlug), slug }),
    { mode: "promiseExit" }
  )
  const create = async (details: ViewDetails, scope: Scope) => {
    const definition = { ...details, settings } satisfies ViewDefinition
    const exit =
      scope === "shared"
        ? Exit.map(await createShared(definition), (view) => view.key)
        : Exit.map(await createPersonal(definition), (pin) => pin.ref)
    if (Exit.isSuccess(exit)) void openView(settings, exit.value)
    return exit
  }
  return (
    <ViewForm
      initial={initial}
      scopes={
        actor.call("views", "create") ? ["shared", "personal"] : ["personal"]
      }
      submitLabel={m.project_views_save_button()}
      onSubmit={create}
      onDone={onDone}
    />
  )
}

export type ComposerMode =
  | Readonly<{ kind: "create"; settings: ViewSettings; initial: ViewDetails }>
  | Readonly<{
      kind: "edit"
      initial: ViewDetails
      save: (details: ViewDetails) => Promise<SubmitExit>
    }>

export function ViewComposer({
  mode,
  open,
  onOpenChange,
  trigger,
  anchor
}: Readonly<{
  mode: ComposerMode
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger?: ReactElement
  anchor?: RefObject<HTMLElement | null>
}>) {
  const close = () => onOpenChange(false)
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal="trap-focus">
      {trigger !== undefined && <PopoverTrigger render={trigger} />}
      <Composer.Popover
        anchor={anchor}
        align="start"
        sideOffset={6}
        aria-label={
          mode.kind === "create"
            ? m.project_views_composer_aria()
            : m.project_views_edit_aria()
        }
      >
        {mode.kind === "create" ? (
          <CreateViewForm
            settings={mode.settings}
            initial={mode.initial}
            onDone={close}
          />
        ) : (
          <ViewForm
            initial={mode.initial}
            scopes={[]}
            submitLabel={m.common_save_button()}
            onSubmit={mode.save}
            onDone={close}
          />
        )}
        <PopoverClose tabIndex={-1} className="sr-only">
          {m.common_close()}
        </PopoverClose>
      </Composer.Popover>
    </Popover>
  )
}
