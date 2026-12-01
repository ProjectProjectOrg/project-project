import { createFileRoute } from "@tanstack/react-router"

import { orgStorage, storageRequest } from "@/features/projects/atoms/storage"
import { StorageSettings } from "@/features/storage/components/StorageSettings"

export const Route = createFileRoute(
  "/_authed/settings/orgs/$orgSlug/integrations/storage/"
)({
  component: StorageSettings,
  loader: ({ context: { registry }, params: { orgSlug } }) => {
    registry.mount(orgStorage(storageRequest(orgSlug)))()
  }
})
