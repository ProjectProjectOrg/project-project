import * as AsyncResult from "effect/reactivity/AsyncResult"
import { useState } from "react"

export function useHeldView<Req, A, E>(
  req: Req,
  result: AsyncResult.AsyncResult<A, E>
) {
  const [held, setHeld] = useState({ req, result })
  if (AsyncResult.isSuccess(result) && held.result !== result)
    setHeld({ req, result })
  return AsyncResult.isInitial(result) && AsyncResult.isSuccess(held.result)
    ? held
    : { req, result }
}
