import { createCommand } from "lexical"

export const UPLOAD_FILES_COMMAND = createCommand<ReadonlyArray<File>>(
  "UPLOAD_FILES_COMMAND"
)
