import { useEffect, useState } from "react"

// A module kept off the first paint: it starts loading when the first
// component using the hook mounts, and the hook returns null until then.
export function lazyModule<Module>(load: () => Promise<Module>) {
  let loaded: Module | null = null
  let loading: Promise<Module> | null = null
  const preload = () => (loading ??= load().then((module) => (loaded = module)))
  return function useModule() {
    const [module, setModule] = useState(loaded)
    useEffect(() => {
      if (module === null) void preload().then(setModule)
    }, [module])
    return module
  }
}
