---
kind: internal
---
Effect 4.2.1. Randomness comes from `SecureRandom` in `effect/crypto`, stored secrets are sealed with `Aead`, and GitHub webhooks are verified with `Mac`. Content and state hashing go through `sha256Hex` in `@pp/db/sha256`, the only `node:crypto` import left in app code. MCP tools register through `registrations`.
