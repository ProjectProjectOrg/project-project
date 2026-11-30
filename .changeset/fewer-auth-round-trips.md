---
kind: improvements
area: self-hosting
---
Requests skip up to three Postgres round trips by reusing Better Auth's session cookie, and keep connections warm
