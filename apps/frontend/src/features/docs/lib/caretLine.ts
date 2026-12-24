export function caretOnLastLine(field: HTMLTextAreaElement) {
  const text = document.createTextNode(field.value)
  const mirror = document.createElement("div")
  mirror.className = field.className
  mirror.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;width:${field.clientWidth}px`
  mirror.append(text)
  field.after(mirror)
  const lines = (from: number) => {
    const range = document.createRange()
    range.setStart(text, from)
    range.setEnd(text, text.length)
    return new Set(Array.from(range.getClientRects(), ({ top }) => top)).size
  }
  const onLast = lines(field.selectionEnd) <= 1
  mirror.remove()
  return onLast
}
