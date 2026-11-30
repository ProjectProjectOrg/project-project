import { RegistryContext, useAtomSet } from "@effect/atom-react"
import type { GithubConnection, Ticket } from "@pp/shared"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuInput,
  DropdownMenuItem,
  DropdownMenuList,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@pp/ui/dropdown-menu"
import { GitBranch, Plus } from "@pp/ui/icons"
import { MiddleTruncate } from "@pp/ui/middle-truncate"
import { Link } from "@tanstack/react-router"
import * as Cause from "effect/Cause"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { useContext, useState, type ReactElement, type RefObject } from "react"

import { fireMutation } from "@/api/viewMutation"
import {
  attachBranch,
  branchAttempt,
  branches,
  branchesRequest,
  stackBranch
} from "@/features/github/atoms/github"
import {
  useBranchResults,
  usePreloadBranches
} from "@/features/github/hooks/useBranchResults"
import { useCanCreateBranches } from "@/features/github/hooks/useCanCreateBranches"
import { useProjectRepos } from "@/features/github/hooks/useProjectRepos"
import {
  branchMenuFilter,
  BranchPickerEntry,
  branchPickerEntries,
  defaultBranchName
} from "@/features/github/lib/branchPicker"
import { branchListRepoId } from "@/features/github/lib/repos"
import { projectRequest } from "@/features/projects/atoms/projects"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { m } from "@/paraglide/messages"

import { BranchPagingNote, BranchResultsFrame } from "./BranchPickerNotes"
import { BranchBadge, RepoSubmenu } from "./BranchPickerOptions"
import { CreateBranchSubmenu } from "./CreateBranchSubmenu"

export type BranchPickerMode = "link" | "stack"

type BranchPickerProps = Readonly<{
  ticket: Pick<Ticket, "id" | "type" | "title" | "status">
  github: GithubConnection
  branchTemplate?: string | null
  mode: BranchPickerMode
}>

type BranchPickerPlacement = Readonly<{
  align?: "start" | "end"
}> &
  (
    | Readonly<{ trigger: ReactElement }>
    | Readonly<{
        anchor: RefObject<HTMLElement | null>
        open: boolean
        onOpenChange: (open: boolean) => void
      }>
  )

export function BranchPicker(props: BranchPickerProps & BranchPickerPlacement) {
  const { ticket, align = "end" } = props
  const repos = useProjectRepos()
  const choosesRepo = props.mode === "link" && repos.length > 1
  const [pickedRepoId, setPickedRepoId] = useState<string | null>(null)
  const github =
    (choosesRepo
      ? repos.find((repo) => repo.repoId === pickedRepoId)
      : undefined) ?? props.github
  const repoId = branchListRepoId(repos, github)
  usePreloadBranches(repoId)
  const setAttempt = useAtomSet(branchAttempt(ticket.id))
  const [ownOpen, setOwnOpen] = useState(false)
  const [query, setQuery] = useState("")
  const controlled = "anchor" in props
  const open = controlled ? props.open : ownOpen
  const setOpen = controlled ? props.onOpenChange : setOwnOpen

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next) setAttempt(null)
        setOpen(next)
      }}
      onOpenChangeComplete={(next) => {
        if (!next) setQuery("")
      }}
      filterable={branchMenuFilter(
        query,
        setQuery,
        props.mode === "link" ? "always" : true
      )}
    >
      {"trigger" in props ? (
        <DropdownMenuTrigger render={props.trigger} />
      ) : null}
      <DropdownMenuContent
        anchor={controlled ? props.anchor : undefined}
        align={align}
        sideOffset={6}
        className="flex w-80 flex-col"
      >
        <BranchPickerList
          ticket={ticket}
          github={github}
          repoId={repoId}
          repoChoice={choosesRepo ? { repos, onChange: setPickedRepoId } : null}
          branchTemplate={props.branchTemplate}
          mode={props.mode}
          query={query}
          onDone={() => setOpen(false)}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type RepoChoice = Readonly<{
  repos: ReadonlyArray<GithubConnection>
  onChange: (repoId: string) => void
}>

function BranchPickerList({
  ticket,
  github,
  repoId,
  repoChoice,
  branchTemplate = null,
  mode,
  query,
  onDone
}: BranchPickerProps &
  Readonly<{
    repoId: string | undefined
    repoChoice: RepoChoice | null
    query: string
    onDone: () => void
  }>) {
  const { orgSlug, slug } = useProjectRoute()
  const results = useBranchResults(query, repoId)
  const defaultBase = github.defaultBaseBranch ?? "main"
  const registry = useContext(RegistryContext)
  const setAttempt = useAtomSet(branchAttempt(ticket.id))
  const request = { req: projectRequest(orgSlug, slug), id: ticket.id }

  const canCreateBranches = useCanCreateBranches()
  const needsGithub = mode === "link" && !canCreateBranches
  const canCreate = mode === "link" && canCreateBranches
  const entries = branchPickerEntries({
    query,
    suggested: defaultBranchName(
      branchTemplate,
      ticket.type,
      ticket.id,
      ticket.title
    ),
    items: results.view?.items ?? [],
    canCreate,
    ticketId: ticket.id,
    defaultBase
  })

  async function connect(name: string) {
    setAttempt({ action: mode === "stack" ? "stack" : "attach", name })
    onDone()
    const atom = mode === "stack" ? stackBranch(request) : attachBranch(request)
    const result = await fireMutation(
      registry,
      atom,
      mode === "stack" || repoId === undefined ? { name } : { name, repoId }
    )
    if (!AsyncResult.isFailure(result)) return
    const failure = Cause.findErrorOption(result.cause)
    if (
      Option.isSome(failure) &&
      Predicate.isTagged(failure.value, "BranchNotFound")
    ) {
      registry.refresh(branches(branchesRequest(orgSlug, slug, "", repoId)))
    }
  }

  const placeholder = canCreate
    ? m.git_branch_picker_placeholder()
    : m.git_search_branches_placeholder()

  return (
    <>
      <DropdownMenuInput
        placeholder={placeholder}
        aria-label={placeholder}
        className="tabular-nums placeholder:font-sans"
      />
      <BranchResultsFrame results={results} empty={entries.length === 0}>
        <DropdownMenuList
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={results.onScroll}
        >
          {needsGithub ? (
            <DropdownMenuItem
              label={m.git_branch_picker_connect_github()}
              render={<Link to="/settings/profile/connections/github" />}
            >
              <Plus />
              {m.git_branch_picker_connect_github()}
            </DropdownMenuItem>
          ) : null}
          {entries.map((entry) =>
            BranchPickerEntry.$match(entry, {
              create: ({ name }) => (
                <CreateBranchSubmenu
                  key={`create:${github.repoId}:${name}`}
                  ticket={ticket}
                  github={github}
                  repoId={repoId}
                  suggestedName={name}
                  onDone={onDone}
                />
              ),
              branch: ({ branch }) => (
                <DropdownMenuItem
                  key={`branch:${branch.name}`}
                  label={branch.name}
                  onClick={() => void connect(branch.name)}
                >
                  <GitBranch />
                  <MiddleTruncate
                    value={branch.name}
                    title={branch.name}
                    className="flex-1 text-foreground tabular-nums"
                  />
                  <BranchBadge branch={branch} defaultBase={defaultBase} />
                </DropdownMenuItem>
              )
            })
          )}
        </DropdownMenuList>
      </BranchResultsFrame>
      <BranchPagingNote results={results} />
      {repoChoice === null ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <RepoSubmenu
              repos={repoChoice.repos}
              value={github}
              onChange={repoChoice.onChange}
            />
          </DropdownMenuGroup>
        </>
      )}
    </>
  )
}
