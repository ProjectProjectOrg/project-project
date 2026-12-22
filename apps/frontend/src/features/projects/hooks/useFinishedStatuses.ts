import { useAtomValue } from "@effect/atom-react"
import { finishedStatusSlugs } from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"

import { statusesFor } from "@/features/projects/atoms/projectStatuses"

import { useProjectRoute } from "./useProject"

export function useFinishedStatuses() {
  const statuses = useAtomValue(statusesFor(useProjectRoute().statusesReq))
  return finishedStatusSlugs(Result.isSuccess(statuses) ? statuses.value : [])
}
