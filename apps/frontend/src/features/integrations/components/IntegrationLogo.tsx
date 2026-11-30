import figmaLogo from "@pp/ui/assets/logos/figma.svg"
import githubDarkLogo from "@pp/ui/assets/logos/github_dark.svg"
import githubLightLogo from "@pp/ui/assets/logos/github_light.svg"
import slackLogo from "@pp/ui/assets/logos/slack.svg"
import { HardDrive, Mail, Timer, type IconType } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import * as Match from "effect/Match"

export type IntegrationKind =
  | "github"
  | "everhour"
  | "figma"
  | "storage"
  | "email"
  | "slack"
  | "t3code"

const ICONS: Readonly<Partial<Record<IntegrationKind, IconType>>> = {
  everhour: Timer,
  storage: HardDrive,
  email: Mail
}

export function IntegrationLogo({
  kind,
  size = "md",
  className
}: Readonly<{
  kind: IntegrationKind
  size?: "sm" | "md" | "lg"
  className?: string
}>) {
  return (
    <span
      aria-hidden
      data-size={size}
      className={cn(
        "group/logo grid size-8 shrink-0 place-items-center rounded-tile border border-border surface-background text-foreground data-[size=lg]:size-12 data-[size=lg]:rounded-md data-[size=sm]:size-4 data-[size=sm]:rounded-none data-[size=sm]:border-0 data-[size=sm]:bg-transparent [&_img]:size-4 data-[size=lg]:[&_img]:size-6 [&_svg]:size-4 data-[size=lg]:[&_svg]:size-6",
        className
      )}
    >
      {Match.value(kind).pipe(
        Match.when("github", () => (
          <>
            <img src={githubLightLogo} alt="" className="dark:hidden" />
            <img src={githubDarkLogo} alt="" className="hidden dark:block" />
          </>
        )),
        Match.when("figma", () => (
          <img src={figmaLogo} alt="" className="object-contain" />
        )),
        Match.when("slack", () => (
          <img src={slackLogo} alt="" className="object-contain" />
        )),
        Match.when("t3code", () => <T3CodeMark />),
        Match.orElse((kind) => <IconTile kind={kind} />)
      )}
    </span>
  )
}

function IconTile({ kind }: Readonly<{ kind: IntegrationKind }>) {
  const Icon = ICONS[kind] ?? Timer
  return <Icon strokeWidth={1.75} />
}

// The "T3" glyphs from T3 Code's logo (assets/prod/logo.svg), without its black
// square, so the mark takes the tile's text colour in both themes.
function T3CodeMark() {
  return (
    <svg
      viewBox="15 36 96 59"
      fill="currentColor"
      className="group-data-[size=lg]/logo:size-9"
    >
      <path d="M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z" />
    </svg>
  )
}
