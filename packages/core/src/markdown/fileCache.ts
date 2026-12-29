type Entry<A> = Readonly<{ stamp: string; value: A }>

export const createFileCache = <A>(capacity: number) => {
  const entries = new Map<string, Entry<A>>()
  let epoch = 0

  const lookup = (file: string, stamp: string) => {
    const entry = entries.get(file)
    if (entry === undefined || entry.stamp !== stamp) return undefined
    entries.delete(file)
    entries.set(file, entry)
    return entry
  }

  const store = (file: string, stamp: string, value: A, since: number) => {
    if (since !== epoch) return
    entries.delete(file)
    entries.set(file, { stamp, value })
    if (entries.size <= capacity) return
    const oldest = entries.keys().next()
    if (!oldest.done) entries.delete(oldest.value)
  }

  const invalidate = (matches: (file: string) => boolean) => {
    epoch += 1
    for (const file of entries.keys()) if (matches(file)) entries.delete(file)
  }

  return {
    epoch: () => epoch,
    lookup,
    store,
    invalidate
  }
}

export type FileCache<A> = ReturnType<typeof createFileCache<A>>
