import claudeLogo from "@pp/ui/assets/logos/claude.svg"
import codexDark from "@pp/ui/assets/logos/codex_dark.svg"
import codexLight from "@pp/ui/assets/logos/codex_light.svg"
import { T3CodeMark } from "@pp/ui/icons"

// The logos the app passes: the provider's, or T3 Code's mark for its default.
export const Claude = () => <img src={claudeLogo} alt="" />

export const Codex = () => (
  <>
    <img src={codexLight} alt="" className="dark:hidden" />
    <img src={codexDark} alt="" className="hidden dark:block" />
  </>
)

export const T3Code = () => <T3CodeMark />
