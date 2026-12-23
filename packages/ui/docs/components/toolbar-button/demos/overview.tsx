import { ListFilter } from "@pp/ui/icons"
import {
  ToolbarButton,
  ToolbarClearButton,
  ToolbarLabel
} from "@pp/ui/toolbar-button"

export default function Overview() {
  return (
    <div className="flex gap-2">
      <ToolbarButton aria-label="Filters">
        <ListFilter className="size-4" strokeWidth={1.75} />
        <ToolbarLabel show>Filters</ToolbarLabel>
      </ToolbarButton>
      <div className="group/toolbar relative flex">
        <ToolbarButton active aria-label="Filters" className="pr-10">
          <ListFilter className="size-4" strokeWidth={1.75} />
          <ToolbarLabel show>Filters</ToolbarLabel>
        </ToolbarButton>
        <ToolbarClearButton label="Clear filters" onClick={() => {}} />
      </div>
    </div>
  )
}
