import {
  getExtensionDependencyFromEditor,
  LexicalBuilder
} from "@lexical/extension"
import { ReactExtension } from "@lexical/react/ReactExtension"
import { ReactProviderExtension } from "@lexical/react/ReactProviderExtension"
import {
  configExtension,
  type AnyLexicalExtensionArgument,
  type LexicalEditor
} from "lexical"
import { useLayoutEffect, useState, type ReactNode } from "react"

// React can throw a render away, so the editor is built in an effect and disposed there.
export function ExtensionComposer({
  extension,
  children
}: Readonly<{ extension: AnyLexicalExtensionArgument; children: ReactNode }>) {
  const [editor, setEditor] = useState<LexicalEditor | null>(null)

  useLayoutEffect(() => {
    const built = LexicalBuilder.fromExtensions([
      ReactProviderExtension,
      configExtension(ReactExtension, { contentEditable: null }),
      extension
    ]).buildEditor()
    // oxlint-disable-next-line react/set-state-in-effect -- the effect owns the editor it builds and disposes
    setEditor(built)
    return () => {
      built.dispose()
    }
  }, [extension])

  if (editor === null) return null
  const { Component } = getExtensionDependencyFromEditor(
    editor,
    ReactExtension
  ).output
  return <Component>{children}</Component>
}
