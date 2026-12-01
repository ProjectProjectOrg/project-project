import { createContext, use } from "react"

export type TicketLayout = "page" | "pane"

export const TicketLayoutContext = createContext<TicketLayout>("page")

// Beside a list the title steps down a size, so it doesn't outrank the page's.
export function useTicketTitleSize() {
  return use(TicketLayoutContext) === "pane"
    ? "text-title"
    : "text-display-compact"
}
