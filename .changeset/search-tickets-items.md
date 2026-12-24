---
kind: improvements
area: agents
notice: true
---
`search_tickets` and `pp tickets search --json` return their matches under `items`

They used to return a bare list. If a script reads `pp tickets search --json`
or the `search_tickets` result, read the matches from `items` instead, as with
`pp tickets list --json`.
