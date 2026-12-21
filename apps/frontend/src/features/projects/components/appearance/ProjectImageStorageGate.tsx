import { useAtomValue } from "@effect/atom-react"
import { Button } from "@pp/ui/button"
import { Database } from "@pp/ui/icons"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { orgStorage, storageRequest } from "@/features/projects/atoms/storage"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { m } from "@/paraglide/messages"

export function ProjectImageStorageGate({
  title,
  body,
  children
}: Readonly<{ title: string; body?: string; children: ReactNode }>) {
  const { orgSlug } = useProjectRoute()
  const storage = useAtomValue(orgStorage(storageRequest(orgSlug)))
  return (
    <AsyncView
      result={storage}
      contained
      onInitial={() => (
        <div
          aria-busy="true"
          className="h-32 animate-pulse rounded-md bg-muted"
        />
      )}
      onSuccess={({ value }) =>
        value.status === "active" ? (
          children
        ) : (
          <div className="flex gap-3 rounded-md surface-muted p-3">
            <Database
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
            <div className="flex flex-col items-start gap-2">
              <span className="text-body font-semibold">{title}</span>
              {body === undefined ? null : (
                <span className="text-body text-muted-foreground">{body}</span>
              )}
              <Button
                variant="tertiary"
                size="sm"
                render={
                  <Link
                    to="/settings/orgs/$orgSlug/integrations/storage"
                    params={{ orgSlug }}
                  />
                }
              >
                {m.project_icon_storage_action()}
              </Button>
            </div>
          </div>
        )
      }
    />
  )
}
