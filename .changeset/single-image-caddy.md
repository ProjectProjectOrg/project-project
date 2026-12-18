---
kind: improvements
area: self-hosting
notice: true
---
One image now serves the app and its frontend, behind Caddy instead of the bundled nginx

The `projectproject-web` image is no longer published. Until you update your
compose file, your install keeps serving its last frontend. Fetch the new
`compose.yaml` and `Caddyfile`, set `DOMAIN` in `.env`, remove the `web`
service from any compose override, then run
`docker compose up -d --remove-orphans`. Caddy gets the HTTPS certificate
itself. "Moving from the bundled nginx to Caddy" in the deploy guide has the
steps and a rollback. To keep your own proxy instead, it must pass WebSockets,
not buffer the live updates stream, allow 2 GiB uploads and close idle
connections to the app within 40 seconds.
