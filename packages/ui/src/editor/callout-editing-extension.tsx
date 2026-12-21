import {
  getExtensionDependencyFromEditor,
  signal,
  type Signal
} from "@lexical/extension"
import { ReactExtension } from "@lexical/react/ReactExtension"
import { useSignalValue } from "@lexical/react/useExtensionSignalValue"
import { useLexicalEditable } from "@lexical/react/useLexicalEditable"
import { mergeRegister } from "@lexical/utils"
import {
  $isCalloutNode,
  CalloutExtension,
  CalloutNode,
  DEFAULT_CALLOUT_ICON,
  type CalloutLook
} from "@pp/editor-schema/callout-node"
import { BLOCK_ICONS } from "@pp/shared"
import {
  $getNodeByKey,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  INSERT_PARAGRAPH_COMMAND,
  configExtension,
  defineExtension,
  type LexicalEditor,
  type NodeKey
} from "lexical"
import { createPortal } from "react-dom"

import { ColorPicker } from "../components/color-picker"
import { IconGridPicker } from "../components/icon-grid-picker"
import { BlockIconGlyph } from "./blocks/block-icon-glyph"
import { m } from "./messages"

// A callout on screen: its look, and the element its buttons go in.
type Callout = CalloutLook & Readonly<{ key: NodeKey; chrome: HTMLElement }>

// Enter on an empty last line leaves the callout, taking the line along,
// as it leaves a list.
function $leaveCallout() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const line = selection.anchor.getNode()
  const callout = line.getParent()
  if (!$isParagraphNode(line) || !line.isEmpty() || !$isCalloutNode(callout))
    return false
  if (line.getNextSibling() !== null || line.getPreviousSibling() === null)
    return false
  callout.insertAfter(line)
  line.selectStart()
  return true
}

// The icon (it opens the block icons) and, on hover, the colour.
function CalloutChrome({
  editor,
  callout
}: Readonly<{ editor: LexicalEditor; callout: Callout }>) {
  const editable = useLexicalEditable()
  const glyph = (
    <BlockIconGlyph
      icon={callout.icon ?? DEFAULT_CALLOUT_ICON}
      color={callout.color}
    />
  )
  if (!editable) return <span data-callout-icon>{glyph}</span>
  const restyle = (look: Partial<CalloutLook>) =>
    editor.update(() => {
      const node = $getNodeByKey(callout.key)
      if ($isCalloutNode(node)) node.setLook(look)
    })
  return (
    <>
      <span data-callout-icon>
        <IconGridPicker
          value={callout.icon ?? DEFAULT_CALLOUT_ICON}
          options={BLOCK_ICONS}
          onChange={(icon) => restyle({ icon })}
          triggerIcon={glyph}
          triggerLabel={m.editor_callout_icon_aria()}
          optionLabel={(name) => m.editor_callout_icon_option_aria({ name })}
          renderIcon={(name) => (
            <BlockIconGlyph
              icon={name}
              color={callout.color}
              className="size-3.5"
            />
          )}
        />
      </span>
      <span data-callout-color>
        <ColorPicker
          value={callout.color}
          onChange={(color) => restyle({ color })}
          ariaLabel={m.editor_callout_color_aria()}
          swatchLabel={(hex) => m.editor_callout_color_swatch_aria({ hex })}
          clear={{
            label: m.editor_callout_color_clear(),
            onClear: () => restyle({ color: null })
          }}
        />
      </span>
    </>
  )
}

function CalloutChromes({
  editor,
  callouts
}: Readonly<{
  editor: LexicalEditor
  callouts: Signal<ReadonlyArray<Callout>>
}>) {
  return useSignalValue(callouts).map((callout) =>
    createPortal(
      <CalloutChrome editor={editor} callout={callout} />,
      callout.chrome,
      callout.key
    )
  )
}

// Callouts as the editor shows them: the icon and colour pickers in each,
// and Enter on an empty last line to leave one.
export const CalloutEditingExtension = defineExtension({
  name: "@pp/callout-editing",
  dependencies: [
    CalloutExtension,
    configExtension(ReactExtension, {
      decorators: [
        ({ context: [editor] }) => (
          <CalloutChromes
            editor={editor}
            callouts={
              getExtensionDependencyFromEditor(editor, CalloutEditingExtension)
                .output
            }
          />
        )
      ]
    })
  ],
  build: () => signal<ReadonlyArray<Callout>>([]),
  register: (editor, _config, state) => {
    const callouts = state.getOutput()
    const keys = new Set<NodeKey>()
    const $callout = (key: NodeKey) => {
      const node = $getNodeByKey(key)
      const chrome = editor
        .getElementByKey(key)
        ?.querySelector<HTMLElement>("[data-callout-chrome]")
      return $isCalloutNode(node) && chrome
        ? [{ key, chrome, icon: node.getIcon(), color: node.getColor() }]
        : []
    }
    return mergeRegister(
      editor.registerCommand(
        INSERT_PARAGRAPH_COMMAND,
        $leaveCallout,
        COMMAND_PRIORITY_LOW
      ),
      editor.registerMutationListener(
        CalloutNode,
        (mutations) => {
          for (const [key, mutation] of mutations)
            if (mutation === "destroyed") keys.delete(key)
            else keys.add(key)
          callouts.value = editor
            .getEditorState()
            .read(() => [...keys].flatMap($callout))
        },
        { skipInitialization: false }
      )
    )
  }
})
