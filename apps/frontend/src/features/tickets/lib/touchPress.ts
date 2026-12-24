const LONG_PRESS_MS = 450
const LONG_PRESS_SLOP_PX = 10

type Point = Readonly<Pick<PointerEvent, "clientX" | "clientY">>

export function touchPress() {
  let origin: Point | null = null
  let timer: ReturnType<typeof window.setTimeout> | undefined
  let touching = false
  let held = false

  const cancel = () => {
    window.clearTimeout(timer)
    origin = null
  }
  const forget = () => {
    cancel()
    touching = false
    held = false
  }
  const finish = (onLongPress: () => boolean) => {
    cancel()
    held = held || onLongPress()
    return held
  }

  return {
    cancel,
    forget,
    finish,
    touching: () => touching,
    start: ({ pointerType }: Readonly<Pick<PointerEvent, "pointerType">>) => {
      forget()
      touching = pointerType === "touch"
    },
    hold: (at: Point, onLongPress: () => boolean) => {
      origin = { clientX: at.clientX, clientY: at.clientY }
      timer = window.setTimeout(() => finish(onLongPress), LONG_PRESS_MS)
    },
    move: ({ clientX, clientY }: Point) => {
      if (
        origin !== null &&
        Math.hypot(clientX - origin.clientX, clientY - origin.clientY) >
          LONG_PRESS_SLOP_PX
      )
        cancel()
    },
    swallowsClick: () => {
      const swallows = held
      held = false
      return swallows
    }
  }
}
