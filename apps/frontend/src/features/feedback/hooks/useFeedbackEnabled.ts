import { useAtomValue } from "@effect/atom-react"
import * as AsyncResult from "effect/reactivity/AsyncResult"

import { feedbackStatus } from "@/features/feedback/atoms/feedback"

export function useFeedbackEnabled(orgSlug: string) {
  const status = useAtomValue(feedbackStatus(orgSlug))
  return AsyncResult.isSuccess(status) && status.value.enabled
}
