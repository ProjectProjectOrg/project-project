import { useAtomSet, useAtomValue } from "@effect/atom-react"
import * as Result from "effect/reactivity/AsyncResult"
import { useEffect, useRef } from "react"

import { projectScope } from "@/api/keys"
import { me, saveTimeZone } from "@/features/auth/atoms/auth"

export function useSaveTimeZone(orgSlug: string, slug: string) {
  const viewer = useAtomValue(me())
  const save = useAtomSet(saveTimeZone)
  const sent = useRef<string>(undefined)
  const saved = Result.isSuccess(viewer)
    ? viewer.value.settings.timeZone
    : undefined
  useEffect(() => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
    if (saved === undefined || saved === timeZone || sent.current === timeZone)
      return
    sent.current = timeZone
    save({ timeZone, scope: projectScope(orgSlug, slug) })
  }, [saved, save, orgSlug, slug])
}
