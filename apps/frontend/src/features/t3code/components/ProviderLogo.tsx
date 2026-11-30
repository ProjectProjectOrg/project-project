import antigravity from "@pp/ui/assets/logos/antigravity.svg"
import claude from "@pp/ui/assets/logos/claude.svg"
import codexDark from "@pp/ui/assets/logos/codex_dark.svg"
import codexLight from "@pp/ui/assets/logos/codex_light.svg"
import cursorDark from "@pp/ui/assets/logos/cursor_dark.svg"
import cursorLight from "@pp/ui/assets/logos/cursor_light.svg"
import grokDark from "@pp/ui/assets/logos/grok_dark.svg"
import grokLight from "@pp/ui/assets/logos/grok_light.svg"
import kiro from "@pp/ui/assets/logos/kiro.svg"
import muse from "@pp/ui/assets/logos/muse.svg"
import ollamaDark from "@pp/ui/assets/logos/ollama_dark.svg"
import ollamaLight from "@pp/ui/assets/logos/ollama_light.svg"
import opencodeDark from "@pp/ui/assets/logos/opencode_dark.svg"
import opencodeLight from "@pp/ui/assets/logos/opencode_light.svg"
import piDark from "@pp/ui/assets/logos/pi_dark.svg"
import piLight from "@pp/ui/assets/logos/pi_light.svg"
import { Bot, T3CodeMark } from "@pp/ui/icons"

// T3 Code's driver kinds, lowercased. Claude's come as `claudeAgent`,
// `claudeCode`, …, so those match on the prefix.
const LOGOS = new Map<string, Readonly<{ light: string; dark: string }>>([
  ["claude", { light: claude, dark: claude }],
  ["codex", { light: codexLight, dark: codexDark }],
  ["cursor", { light: cursorLight, dark: cursorDark }],
  ["grok", { light: grokLight, dark: grokDark }],
  ["opencode", { light: opencodeLight, dark: opencodeDark }],
  ["ollama", { light: ollamaLight, dark: ollamaDark }],
  ["pi", { light: piLight, dark: piDark }],
  ["antigravity", { light: antigravity, dark: antigravity }],
  ["kiro", { light: kiro, dark: kiro }],
  ["muse", { light: muse, dark: muse }]
])

/**
 * A T3 Code provider's logo, from the kind of agent it runs (`claudeAgent`,
 * `codex`, …); a robot for kinds without one, and T3 Code's mark for its
 * own default (`null`).
 */
export function ProviderLogo({
  driverKind
}: Readonly<{ driverKind: string | null }>) {
  if (driverKind === null) return <T3CodeMark />
  const kind = driverKind.toLowerCase()
  const logo = LOGOS.get(kind.startsWith("claude") ? "claude" : kind)
  if (logo === undefined) return <Bot strokeWidth={1.75} />
  if (logo.light === logo.dark) return <img src={logo.light} alt="" />
  return (
    <>
      <img src={logo.light} alt="" className="dark:hidden" />
      <img src={logo.dark} alt="" className="hidden dark:block" />
    </>
  )
}
