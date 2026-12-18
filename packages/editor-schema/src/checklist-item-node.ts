import { ListItemNode } from "@lexical/list"

export class ChecklistItemNode extends ListItemNode {
  $config() {
    return this.config("pp-listitem", { extends: ListItemNode })
  }
}
