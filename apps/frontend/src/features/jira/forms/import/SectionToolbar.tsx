import { Input } from "@pp/ui/input"
import { SegmentedTabs } from "@pp/ui/segmented-tabs"
import type { ReactNode } from "react"

import type { RowFilter } from "@/features/jira/lib/setup"
import { m } from "@/paraglide/messages"

export function SectionToolbar({
  filter,
  onFilter,
  attention,
  searchLabel,
  children
}: Readonly<{
  filter: RowFilter
  onFilter: (filter: RowFilter) => void
  attention: number
  searchLabel: string
  children?: ReactNode
}>) {
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-2">
      <Input
        size="sm"
        type="search"
        aria-label={searchLabel}
        placeholder={searchLabel}
        value={filter.query}
        onChange={(event) =>
          onFilter({ ...filter, query: event.currentTarget.value })
        }
        className="w-full shrink-0 sm:w-48"
      />
      <SegmentedTabs
        variant="inline"
        aria-label={m.jira_import_filter_label()}
        value={filter.attentionOnly ? "attention" : "all"}
        onValueChange={(key) =>
          onFilter({ ...filter, attentionOnly: key === "attention" })
        }
        items={[
          { key: "all", label: m.jira_import_filter_all() },
          {
            key: "attention",
            label: m.jira_import_filter_attention(),
            badge: attention
          }
        ]}
      />
      {children === undefined ? null : (
        <div className="flex min-w-0 flex-wrap items-center gap-1 max-sm:-ml-3 sm:-mr-3 sm:ml-auto sm:justify-end">
          {children}
        </div>
      )}
    </div>
  )
}
