import { $createLinkNode } from "@lexical/link"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  LexicalTypeaheadMenuPlugin,
  MenuOption
} from "@lexical/react/LexicalTypeaheadMenuPlugin"
import {
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_NORMAL,
  type TextNode
} from "lexical"
import { useState } from "react"

import { FileText, Hash } from "../components/icons"
import { MenuHighlight } from "../components/menu-highlight"
import { MenuNote } from "../components/menu-note"
import {
  menuItemClass,
  menuLabelClass,
  menuPopupClass
} from "../components/menu-styles"
import { cn } from "../lib/utils"
import { m } from "./messages"
import { useEditorServices, type DocLink } from "./services"
import { TypeaheadPortal } from "./typeahead-portal"

const LIMIT = 8

// "[[" and a title, as Obsidian has it: no line break or brackets in it.
// "#" after the title goes on to the doc's headings.
const DOC_LINK_TRIGGER = /\[\[([^[\]\n]{0,96})$/

const linkText = (doc: DocLink) =>
  doc.heading === null ? doc.title : `${doc.title} › ${doc.heading}`

class DocLinkOption extends MenuOption {
  constructor(public readonly doc: DocLink) {
    super(doc.id)
  }
}

const triggerFn = (text: string) => {
  const match = DOC_LINK_TRIGGER.exec(text)
  return match === null
    ? null
    : {
        leadOffset: match.index,
        matchingString: match[1] ?? "",
        replaceableString: match[0]
      }
}

// "[[" opens the project's docs; picking one writes a link to it, titled
// like the doc, or like the doc and the heading ("Runbook › Steps").
export function DocLinksPlugin() {
  const [query, setQuery] = useState<string | null>(null)
  const { DocLinks } = useEditorServices()
  return (
    <DocLinks query={query}>
      {(docs) => <DocLinksTypeahead docs={docs} setQuery={setQuery} />}
    </DocLinks>
  )
}

function DocLinksTypeahead({
  docs,
  setQuery
}: Readonly<{
  docs: ReadonlyArray<DocLink>
  setQuery: (query: string | null) => void
}>) {
  const [editor] = useLexicalComposerContext()
  const options = docs.slice(0, LIMIT).map((doc) => new DocLinkOption(doc))

  const onSelectOption = (
    option: DocLinkOption,
    nodeToReplace: TextNode | null,
    closeMenu: () => void
  ) => {
    editor.update(() => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) return
      const link = $createLinkNode(option.doc.href).append(
        $createTextNode(linkText(option.doc))
      )
      if (nodeToReplace) nodeToReplace.replace(link)
      else selection.insertNodes([link])
      const space = $createTextNode(" ")
      link.insertAfter(space)
      space.selectEnd()
      closeMenu()
    })
  }

  return (
    <LexicalTypeaheadMenuPlugin<DocLinkOption>
      commandPriority={COMMAND_PRIORITY_NORMAL}
      onQueryChange={setQuery}
      onClose={() => setQuery(null)}
      onSelectOption={onSelectOption}
      triggerFn={triggerFn}
      options={options}
      menuRenderFn={(
        anchorRef,
        { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }
      ) =>
        anchorRef.current === null ? null : (
          <TypeaheadPortal anchor={anchorRef.current}>
            <div
              id="typeahead-menu"
              role="listbox"
              aria-label={m.editor_doc_links_heading()}
              data-open=""
              className={cn(menuPopupClass, "relative mt-1 w-72 p-[5px]")}
            >
              <MenuHighlight />
              <div aria-hidden className={menuLabelClass}>
                {m.editor_doc_links_heading()}
              </div>
              {options.length === 0 && (
                <MenuNote tone="muted">{m.editor_doc_links_empty()}</MenuNote>
              )}
              {options.map((option, index) => (
                <div
                  key={option.key}
                  id={`typeahead-item-${index}`}
                  ref={(element) => option.setRefElement(element)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === selectedIndex}
                  data-highlighted={index === selectedIndex ? "" : undefined}
                  onMouseMove={() => {
                    if (index !== selectedIndex) setHighlightedIndex(index)
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    selectOptionAndCleanUp(option)
                  }}
                  className={menuItemClass}
                >
                  {option.doc.heading === null ? (
                    <FileText strokeWidth={1.75} />
                  ) : (
                    <Hash strokeWidth={1.75} />
                  )}
                  <span className="truncate">
                    {option.doc.heading ?? option.doc.title}
                  </span>
                </div>
              ))}
            </div>
          </TypeaheadPortal>
        )
      }
    />
  )
}
