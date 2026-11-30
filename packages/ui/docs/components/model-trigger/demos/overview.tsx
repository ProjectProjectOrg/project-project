import { ModelTrigger } from "@pp/ui/model-trigger"

import { Claude, Codex, T3Code } from "./logos"

// Every state, on the settings page's field and as a composer chip: a model
// with its provider account, one without, T3 Code's default (no effort),
// hover and disabled (while the models load).
export default function Overview() {
  return (
    <div className="@container w-full">
      <div className="grid grid-cols-1 gap-8 @2xl:grid-cols-2">
        <div className="flex flex-col items-start gap-3">
          <p className="text-caption text-muted-foreground">Field</p>
          <ModelTrigger
            logo={<Claude />}
            name="Claude Opus 5.5"
            detail="Personal"
            effort="Medium"
          />
          <ModelTrigger logo={<Codex />} name="gpt-6.2-sol" effort="Low" />
          <ModelTrigger logo={<T3Code />} name="T3 Code's default" />
          <ModelTrigger
            logo={<Claude />}
            name="Claude Opus 5.5"
            effort="High"
            data-force="hover"
          />
          <ModelTrigger
            logo={<Claude />}
            name="Claude Opus 5.5"
            effort="High"
            disabled
          />
        </div>
        <div className="flex flex-col items-start gap-3">
          <p className="text-caption text-muted-foreground">Chip</p>
          <ModelTrigger
            size="chip"
            logo={<Claude />}
            name="Opus 5.5"
            effort="Medium"
          />
          <ModelTrigger
            size="chip"
            logo={<Codex />}
            name="gpt-6.2-sol"
            effort="Low"
          />
          <ModelTrigger size="chip" logo={<T3Code />} name="Default model" />
          <ModelTrigger
            size="chip"
            logo={<Claude />}
            name="Opus 5.5"
            effort="High"
            data-force="hover"
          />
        </div>
      </div>
    </div>
  )
}
