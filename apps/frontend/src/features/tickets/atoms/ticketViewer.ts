import { statusPhaseLookup, type TicketViewer } from "@pp/shared"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"

import { currentUserId } from "@/features/auth/atoms/auth"
import {
  projectEstimation,
  type ProjectRequest
} from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { todayAtom } from "@/lib/relativeTime"

export const ticketViewer = Atom.family((req: ProjectRequest) =>
  Atom.make((get) => {
    const statuses = get(
      statusesFor(statusesRequest(req.params.orgSlug, req.params.slug))
    )
    return {
      id: get(currentUserId),
      estimation: get(projectEstimation(req)),
      phaseOf: statusPhaseLookup(
        AsyncResult.isSuccess(statuses) ? statuses.value : []
      ),
      today: get(todayAtom)
    } satisfies TicketViewer
  })
)
