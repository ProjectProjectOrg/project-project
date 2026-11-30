import * as Layer from "effect/Layer"

import * as Connections from "./Connections"
import * as Launch from "./Launch"
import * as LaunchSettings from "./LaunchSettings"

/** Everything the package offers, needing only `T3CodeHost` and the platform. */
export const T3CodeServicesLive = Launch.layer.pipe(
  Layer.provideMerge(LaunchSettings.layer),
  Layer.provideMerge(Connections.layer)
)
