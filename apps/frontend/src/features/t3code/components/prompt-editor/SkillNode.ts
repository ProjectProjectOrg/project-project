import {
  $applyNodeReplacement,
  type EditorConfig,
  type LexicalNode,
  type SerializedTextNode,
  TextNode
} from "lexical"

export const SKILL_CLASS =
  "pp-badge [--badge-tone:var(--state-merged)] rounded-md px-1 py-0.5 [box-decoration-break:clone]"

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
