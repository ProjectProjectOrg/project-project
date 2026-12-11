import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  freeViewKey,
  PersonalViewId,
  ViewOrderKey,
  type ViewDefinition,
  type ViewLayout,
  type ViewSettings
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Composer } from "@pp/ui/composer"
import { Input } from "@pp/ui/input"
import { Popover, PopoverClose, PopoverTrigger } from "@pp/ui/popover"
import { SegmentedTabs } from "@pp/ui/segmented-tabs"
import * as Result from "effect/reactivity/AsyncResult"
import { generateKeyBetween } from "fractional-indexing"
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
import {
  createSharedView,
  viewsFor,
  viewsRequest
} from "@/features/views/atoms/views"
import { ViewIcon } from "@/features/views/components/ViewIcon"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

export type ViewDetails = Omit<ViewDefinition, "settings">

type Scope = "shared" | "personal"

export const blankViewDetails = {
  name: "",
  icon: null,
  color: null,
  description: ""
} satisfies ViewDetails

function ViewForm({
  initial,
  layout,
  scopes,
  submitLabel,
  onSubmit,
  onDone
}: Readonly<{
  initial: ViewDetails
  layout: ViewLayout
  scopes: ReadonlyArray<Scope>
  submitLabel: string
  // Saves show at once; a failure shows in the sidebar once the form is gone.
  onSubmit: (details: ViewDetails, scope: Scope) => void
  onDone: () => void
}>) {
  const [details, setDetails] = useState(initial)
  const [scope, setScope] = useState<Scope>(scopes[0] ?? "personal")
  const name = details.name.trim()
  const canSubmit = name !== ""
  const patch = (next: Partial<ViewDetails>) =>
    setDetails((current) => ({ ...current, ...next }))

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!canSubmit) return
    onSubmit(
      { ...details, name, description: details.description.trim() },
      scope
    )
    onDone()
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
      <Composer.Tray>
        <Composer.Footer>
          <IconAndColorField
            icon={details.icon}
            triggerIcon={
              <ViewIcon
                icon={details.icon}
                color={details.color}
                layout={layout}
              />
            }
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
            <Button type="submit" size="sm" disabled={!canSubmit}>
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
  const req = viewsRequest(orgSlug, slug)
  const shared = useAtomValue(viewsFor(req))
  const createShared = useAtomSet(createSharedView(req))
  const createPersonal = useAtomSet(
    createPersonalView({ req: pinsRequest(orgSlug), slug })
  )
  // The new view's key or id is known up front, so it opens right away.
  const create = (details: ViewDetails, scope: Scope) => {
    const payload = { ...details, settings } satisfies ViewDefinition
    if (scope === "personal") {
      // An event handler, outside Effect: no Crypto service to reach for.
      // @effect-diagnostics-next-line cryptoRandomUUID:off
      const id = PersonalViewId.make(crypto.randomUUID())
      createPersonal({ id, ...payload })
      void openView(settings, id)
      return
    }
    const views = Result.isSuccess(shared) ? shared.value : []
    const key = freeViewKey(
      payload.name,
      new Set(views.map((view) => view.key))
    )
    const orderKey = ViewOrderKey.make(
      generateKeyBetween(views.at(-1)?.orderKey ?? null, null)
    )
    createShared({ payload, prediction: { key, orderKey } })
    void openView(settings, key)
  }
  return (
    <ViewForm
      initial={initial}
      layout={settings.layout}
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
      layout: ViewLayout
      save: (details: ViewDetails) => void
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
            layout={mode.layout}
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
