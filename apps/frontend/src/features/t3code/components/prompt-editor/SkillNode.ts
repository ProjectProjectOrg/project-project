import {
  $applyNodeReplacement,
  type EditorConfig,
  type LexicalNode,
  type SerializedTextNode,
  TextNode
} from "lexical"

// The badge's tone-built fill and ink (theme.css `.pp-badge`), inline.
export const SKILL_CLASS =
  "pp-badge [--badge-tone:var(--state-merged)] rounded-md px-1 py-0.5 [box-decoration-break:clone]"

/**
 * A `$skill` mention, drawn as a violet badge so it reads as the workflow
 * T3 Code runs, apart from the grey field chips. It stays plain text in the
 * template, so it can be typed and edited like any word.
 */
export class SkillNode extends TextNode {
  static getType() {
    return "t3code-skill"
  }

  static clone(node: SkillNode) {
    return new SkillNode(node.__text, node.__key)
  }

  static importJSON(json: SerializedTextNode) {
    return $createSkillNode(json.text).updateFromJSON(json)
  }

  createDOM(config: EditorConfig) {
    const dom = super.createDOM(config)
    dom.className = SKILL_CLASS
    return dom
  }

  canInsertTextBefore() {
    return false
  }

  // Typing at its end goes on with the skill's name; a space ends it, and
  // the editor splits the space off into text.
  canInsertTextAfter() {
    return true
  }

  isTextEntity() {
    return true
  }
}

export const $createSkillNode = (text: string) =>
  $applyNodeReplacement(new SkillNode(text))

export const $isSkillNode = (
  node: LexicalNode | null | undefined
): node is SkillNode => node instanceof SkillNode
