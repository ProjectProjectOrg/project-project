import { createCimdClientDiscovery } from "@better-auth/cimd"

import { fetchClientMetadataResource } from "./cimdTransport"

export const clientMetadataDocuments = () => {
  const discovery = createCimdClientDiscovery({
    fetchClientMetadataResource,
    metadataProfile: "mcp-2026-07-28"
  })
  const resolve: typeof discovery.resolve = async (ctx, clientId, known) => {
    if (known === null) return discovery.resolve(ctx, clientId, known)
    try {
      return await discovery.resolve(ctx, clientId, known)
    } catch (cause) {
      ctx.context.logger.warn(
        `Kept the stored registration of ${clientId}: its metadata document could not be refreshed`,
        cause
      )
      return known
    }
  }
  return { clientDiscovery: { ...discovery, resolve } }
}
