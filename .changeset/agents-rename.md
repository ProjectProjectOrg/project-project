---
kind: internal
follows: 701
---
Starting an agent on a ticket now goes through a provider-neutral agents layer: `POST .../tickets/:id/agents/start`, the `agent_start` table, `agent_started` / `agent_start_failed` activity and `agent:t3code:<memberId>` assignees.
