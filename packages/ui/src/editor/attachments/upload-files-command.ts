import type { LexicalCommand } from "lexical"

export const UPLOAD_FILES_COMMAND: LexicalCommand<ReadonlyArray<File>> = {
  type: "UPLOAD_FILES_COMMAND"
}
