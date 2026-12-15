import { agentAssignee, agentAssigneeId, type Member } from "@pp/shared"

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
    id: agentAssigneeId("t3code", owner.id),
    name: m.tickets_assignee_t3code({ name: owner.name || owner.email }),
    email: owner.email,
    username: null,
    image: owner.image
  }) satisfies Assignee

const peopleIndex = new WeakMap<
  ReadonlyArray<Person>,
  ReadonlyMap<string, Person>
>()

const peopleMapOf = (people: ReadonlyArray<Person>) => {
  let map = peopleIndex.get(people)
  if (map === undefined) {
    map = new Map(people.map((person) => [person.id, person]))
    peopleIndex.set(people, map)
  }
  return map
}

const EMPTY_ASSIGNEES: ReadonlyArray<Assignee> = []

export const resolveAssignees = (
  assignees: ReadonlyArray<string>,
  people: ReadonlyArray<Person>
) => {
  if (assignees.length === 0) return EMPTY_ASSIGNEES
  const byId = peopleMapOf(people)
  const resolved: Array<Assignee> = []
  for (const id of assignees) {
    const agent = agentAssignee(id)
    const member = byId.get(agent?.owner ?? id)
    if (member !== undefined)
      resolved.push(agent === null ? member : t3CodeOf(member))
  }
  return resolved
}

export const assigneeOptions = (
  members: ReadonlyArray<Member>,
  viewerId: string | undefined,
  t3CodeConnected: boolean,
  assigned: ReadonlyArray<string>
) =>
  members.flatMap<Assignee>((member) =>
    member.id === viewerId &&
    (t3CodeConnected || assigned.includes(agentAssigneeId("t3code", member.id)))
      ? [member, t3CodeOf(member)]
      : [member]
  )

export const editableAssignees = (
  assignees: ReadonlyArray<string>,
  viewerId: string | undefined
) =>
  assignees.filter((id) => {
    const agent = agentAssignee(id)
    return agent === null || agent.owner === viewerId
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
