import * as Layer from "effect/Layer"

import * as Connections from "./Connections"
import * as LaunchSettings from "./LaunchSettings"

/** Everything the package offers, needing only `T3CodeHost` and the platform. */
export const T3CodeServicesLive = LaunchSettings.layer.pipe(
  Layer.provideMerge(Connections.layer)
)
