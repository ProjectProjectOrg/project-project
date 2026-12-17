import { Button } from "@pp/ui/button"
import { avatarColor } from "@pp/ui/lib/avatarColor"
import { spring } from "@pp/ui/lib/springs"
import { MemberAvatar, type AvatarSubject } from "@pp/ui/member-avatar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@pp/ui/tooltip"
import { AnimatePresence, m as motion } from "motion/react"

import { m } from "@/paraglide/messages"

const jumpTo = (memberId: string) =>
  document
    .querySelector(`[data-peer-caret="${CSS.escape(memberId)}"]`)
    ?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth"
    })

// Who else has the doc open, on the title row. Each avatar is ringed in the
// colour of that person's caret, so it ties to their selection in the text,
// and pressing it scrolls to where they are. People fade in and out as they
// come and go, so the row never jumps.
export function DocPresenceStack({
  members
}: Readonly<{ members: ReadonlyArray<AvatarSubject> }>) {
  return (
    <div className="ml-auto flex shrink-0 items-center -space-x-3">
      <AnimatePresence initial={false}>
        {members.map((member) => {
          const name = member.name ?? member.email ?? ""
          return (
            <motion.span
              key={member.id}
              className="flex"
              initial={{ opacity: 0, x: 4 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 4, transition: spring.moderate.exit }}
              transition={spring.moderate}
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="square-7"
                      aria-label={m.project_docs_presence_jump({ name })}
                      onClick={() => jumpTo(member.id)}
                    />
                  }
                >
                  <span
                    className="relative flex rounded-full corner-squircle before:pointer-events-none before:absolute before:-inset-0.5 before:rounded-full before:border before:border-(--peer) before:corner-squircle"
                    style={{
                      "--peer": avatarColor(member.id)?.hex ?? "var(--border)"
                    }}
                  >
                    <MemberAvatar member={member} size={20} />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{name}</TooltipContent>
              </Tooltip>
            </motion.span>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
