// oxlint-disable-next-line import/no-unassigned-import -- the augmentation below needs React's types loaded
import "react"

declare module "react" {
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined
  }
}
