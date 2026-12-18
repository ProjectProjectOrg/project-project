---
kind: internal
follows: 751
---
Docs open again on servers built without React: the editor's nodes and markdown rules move into `@pp/editor-schema`, a React-free package the server and browser share, so both register the same nodes (links typed as `www.` included). If the editor worker fails, the server exits so its container restarts instead of hanging every doc, and checklist items ticked from now on stay ticked after a reload
