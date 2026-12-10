import { useEffect, useState } from "react"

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
