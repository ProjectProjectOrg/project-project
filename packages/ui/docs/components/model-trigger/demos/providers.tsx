import antigravity from "@pp/ui/assets/logos/antigravity.svg"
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
import { Bot } from "@pp/ui/icons"
import { ModelTrigger } from "@pp/ui/model-trigger"

import { Claude, Codex, T3Code } from "./logos"

const Themed = ({ light, dark }: Readonly<{ light: string; dark: string }>) => (
  <>
    <img src={light} alt="" className="dark:hidden" />
    <img src={dark} alt="" className="hidden dark:block" />
  </>
)

// Every agent T3 Code runs, as a composer chip. Agents without a logo get
// a robot.
const PROVIDERS = [
  { name: "T3 Code's default", logo: <T3Code /> },
  { name: "Claude", logo: <Claude /> },
  { name: "Codex", logo: <Codex /> },
  { name: "Cursor", logo: <Themed light={cursorLight} dark={cursorDark} /> },
  {
    name: "OpenCode",
    logo: <Themed light={opencodeLight} dark={opencodeDark} />
  },
  { name: "Grok", logo: <Themed light={grokLight} dark={grokDark} /> },
  { name: "Ollama", logo: <Themed light={ollamaLight} dark={ollamaDark} /> },
  { name: "Pi", logo: <Themed light={piLight} dark={piDark} /> },
  { name: "Antigravity", logo: <img src={antigravity} alt="" /> },
  { name: "Kiro", logo: <img src={kiro} alt="" /> },
  { name: "Muse", logo: <img src={muse} alt="" /> },
  { name: "Other agents", logo: <Bot strokeWidth={1.75} /> }
]

export default function Providers() {
  return (
    <div className="flex flex-wrap gap-2">
      {PROVIDERS.map((provider) => (
        <ModelTrigger
          key={provider.name}
          size="chip"
          logo={provider.logo}
          name={provider.name}
        />
      ))}
    </div>
  )
}
