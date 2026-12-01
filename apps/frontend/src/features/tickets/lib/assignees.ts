import { t3CodeAssigneeId, t3CodeAssigneeOwner, type Member } from "@pp/shared"

import { m } from "@/paraglide/messages"

export type Person = Pick<
  Member,
  "id" | "name" | "email" | "username" | "image"
>

export type Assignee = Omit<Person, "id"> & Readonly<{ id: string }>

export const toggleAssignee = (assignees: ReadonlyArray<string>, id: string) =>
  assignees.includes(id)
    ? assignees.filter((assignee) => assignee !== id)
    : [...assignees, id]

const t3CodeOf = (owner: Person) =>
  ({
    id: t3CodeAssigneeId(owner.id),
    name: m.tickets_assignee_t3code({ name: owner.name || owner.email }),
    email: owner.email,
    username: null,
    image: owner.image
  }) satisfies Assignee

export const resolveAssignees = (
  assignees: ReadonlyArray<string>,
  people: ReadonlyArray<Person>
) =>
  assignees.flatMap<Assignee>((id) => {
    const owner = t3CodeAssigneeOwner(id)
    const member = people.find((each) => each.id === (owner ?? id))
    if (member === undefined) return []
    return [owner === null ? member : t3CodeOf(member)]
  })

export const assigneeOptions = (
  members: ReadonlyArray<Member>,
  viewerId: string | undefined,
  t3CodeConnected: boolean,
  assigned: ReadonlyArray<string>
) =>
  members.flatMap<Assignee>((member) =>
    member.id === viewerId &&
    (t3CodeConnected || assigned.includes(t3CodeAssigneeId(member.id)))
      ? [member, t3CodeOf(member)]
      : [member]
  )

export const editableAssignees = (
  assignees: ReadonlyArray<string>,
  viewerId: string | undefined
) =>
  assignees.filter((id) => {
    const owner = t3CodeAssigneeOwner(id)
    return owner === null || owner === viewerId
  })

export const unassignAll = (
  assigneeLists: ReadonlyArray<ReadonlyArray<string>>,
  viewerId: string | undefined
) => ({
  remove: [
    ...new Set(
      assigneeLists.flatMap((assignees) =>
        editableAssignees(assignees, viewerId)
      )
    )
  ]
})
