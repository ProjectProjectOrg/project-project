import { useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  freeViewKey,
  PersonalViewId,
  ViewOrderKey,
  type Project,
  type ViewDefinition,
  type ViewLayout,
  type ViewSettings
} from "@pp/shared"
import { Button } from "@pp/ui/button"
import { Composer } from "@pp/ui/composer"
import { Input } from "@pp/ui/input"
import { Popover, PopoverClose } from "@pp/ui/popover"
import { useNavigate, useRouter } from "@tanstack/react-router"
import * as Exit from "effect/Exit"
import * as Result from "effect/reactivity/AsyncResult"
import { generateKeyBetween } from "fractional-indexing"
import {
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from "react"

import { IconAndColorField } from "@/features/library/components/DefinitionAside"
import { createPersonalView, pinsRequest } from "@/features/pins/atoms/pins"
import { ProjectSelect } from "@/features/projects/components/ProjectSelect"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  createSharedView,
  viewsFor,
  viewsRequest
} from "@/features/views/atoms/views"
import { ViewIcon } from "@/features/views/components/ViewIcon"
import { ViewScopeSelect } from "@/features/views/components/ViewScopeSelect"
import { useOpenView } from "@/features/views/hooks/useOpenView"
import type { SavedView } from "@/features/views/lib/savedViews"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

export type ViewDetails = Omit<ViewDefinition, "settings">

type Scope = SavedView["kind"]

export const blankViewDetails = {
  name: "",
  icon: null,
  color: null,
  description: ""
} satisfies ViewDetails

function ViewForm({
  header,
  initial,
  layout,
  scopes,
  submitLabel,
  onSubmit,
  onDone
}: Readonly<{
  header?: ReactNode
  initial: ViewDetails
  layout: ViewLayout
  // The first is picked to start with.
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
      {header}
      <Composer.Title>
        <Input
          variant="bare"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus follows the click that opened the form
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
        <textarea
          aria-label={m.project_views_description_placeholder()}
          placeholder={m.project_views_description_placeholder()}
          value={details.description}
          maxLength={200}
          onKeyDown={onSubmitShortcut}
          onChange={(event) => patch({ description: event.target.value })}
          className="block field-sizing-content min-h-32 w-full resize-none bg-transparent text-body outline-none placeholder:text-muted-foreground"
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
            iconClear={{
              label: m.project_views_icon_layout(),
              icon: (
                <ViewIcon icon={null} color={details.color} layout={layout} />
              ),
              onClear: () => patch({ icon: null })
            }}
            color={details.color}
            onIcon={(icon) => patch({ icon })}
            onColor={(color) => patch({ color })}
          />
          {scopes.length > 0 && (
            <ViewScopeSelect
              value={scope}
              scopes={scopes}
              onChange={setScope}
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
  project,
  settings,
  initial,
  initialScope,
  onDone
}: Readonly<{
  project: Project
  settings: ViewSettings
  initial: ViewDetails
  initialScope: Scope
  onDone: () => void
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const actor = useProjectActor()
  const openView = useOpenView()
  const req = viewsRequest(orgSlug, slug)
  const shared = useAtomValue(viewsFor(req))
  const createShared = useAtomSet(createSharedView(req), {
    mode: "promiseExit"
  })
  const router = useRouter()
  const navigate = useNavigate()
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
    void openView(settings, key)
    void createShared({ payload, prediction: { key, orderKey } }).then(
      (exit) => {
        if (Exit.isSuccess(exit) && exit.value.key !== key)
          void navigate({
            to: router.state.location.pathname,
            search: (previous) =>
              previous.savedView === key
                ? { ...previous, savedView: exit.value.key }
                : previous,
            replace: true,
            resetScroll: false
          })
      }
    )
  }
  return (
    <ViewForm
      header={
        <Composer.Header>
          <ProjectSelect
            orgSlug={orgSlug}
            projects={[project]}
            value={project.slug}
            onChange={() => undefined}
            readOnly
          />
          <h2 className="text-body font-normal text-muted-foreground">
            {m.project_views_save_title()}
          </h2>
        </Composer.Header>
      }
      initial={initial}
      layout={settings.layout}
      scopes={
        !actor.call("views", "create")
          ? ["personal"]
          : initialScope === "personal"
            ? ["personal", "shared"]
            : ["shared", "personal"]
      }
      submitLabel={m.project_views_save_button()}
      onSubmit={create}
      onDone={onDone}
    />
  )
}

export function ViewEditor({
  initial,
  layout,
  save,
  onClose,
  anchor
}: Readonly<{
  initial: ViewDetails
  layout: ViewLayout
  save: (details: ViewDetails) => void
  onClose: () => void
  anchor: RefObject<HTMLElement | null>
}>) {
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      modal="trap-focus"
    >
      <Composer.Popover
        anchor={anchor}
        align="start"
        sideOffset={6}
        aria-label={m.project_views_edit_aria()}
      >
        <ViewForm
          initial={initial}
          layout={layout}
          scopes={[]}
          submitLabel={m.common_save_button()}
          onSubmit={save}
          onDone={onClose}
        />
        <PopoverClose tabIndex={-1} className="sr-only">
          {m.common_close()}
        </PopoverClose>
      </Composer.Popover>
    </Popover>
  )
}
