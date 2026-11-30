import { Button } from "@pp/ui/button"
import { Composer } from "@pp/ui/composer"
import { Folder, GitBranch } from "@pp/ui/icons"
import { ModelTrigger } from "@pp/ui/model-trigger"

import { Claude } from "./logos"

// The ticket's "Start in T3 Code" composer: the model chip sits in the tray
// between the T3 Code project and the working copy.
export default function InTheComposer() {
  return (
    <div className="flex w-full justify-center">
      <div className="flex w-full max-w-xl flex-col">
        <Composer.Surface>
          <form
            className="flex flex-col"
            onSubmit={(event) => event.preventDefault()}
          >
            <Composer.Header>
              <h2 className="truncate text-body font-normal text-muted-foreground">
                Start PP-12 in T3 Code
              </h2>
            </Composer.Header>
            <Composer.Body>
              <textarea
                aria-label="Instructions for the agent (optional)"
                placeholder="Instructions for the agent (optional)"
                className="block field-sizing-content min-h-24 w-full resize-none bg-transparent text-body outline-none placeholder:text-muted-foreground"
              />
            </Composer.Body>
            <Composer.Tray>
              <Composer.Fields>
                <Button type="button" variant="ghost" tone="strong" size="sm">
                  <Folder className="size-3.5" strokeWidth={1.75} />
                  vite-react-template
                </Button>
                <ModelTrigger
                  size="chip"
                  logo={<Claude />}
                  name="Opus 5.5"
                  effort="Medium"
                />
                <Button type="button" variant="ghost" tone="strong" size="sm">
                  <GitBranch className="size-3.5" strokeWidth={1.75} />
                  New worktree
                </Button>
              </Composer.Fields>
              <Composer.Footer>
                <Composer.Hint>
                  Your prompt with this ticket, plus what you write here.
                </Composer.Hint>
                <Composer.Actions>
                  <Button type="button" variant="ghost" size="sm">
                    Cancel
                  </Button>
                  <Button type="submit" size="sm">
                    Start
                  </Button>
                </Composer.Actions>
              </Composer.Footer>
            </Composer.Tray>
          </form>
        </Composer.Surface>
      </div>
    </div>
  )
}
