import { createContext, use } from "react"

export type TicketLayout = "page" | "pane"

export const TicketLayoutContext = createContext<TicketLayout>("page")

export function useTicketTitleSize() {
  return use(TicketLayoutContext) === "pane"
    ? "text-title"
    : "text-display-compact"
}
