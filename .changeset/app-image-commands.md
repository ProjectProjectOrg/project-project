---
kind: improvements
area: self-hosting
notice: true
---
Migrations and operator commands run through `projectproject` in the app image

The image no longer contains Bun or the source. If you keep your own
`docker-compose.yml`, remove the `migrations` service and the `migrations`
entry under `app`'s `depends_on`: `app` applies migrations itself every time
it starts. Run them by hand with
`docker compose run --rm app projectproject migrate`, bootstrap the first org
with `docker compose run --rm app projectproject bootstrap-org` and rebuild
the ticket index with
`docker compose run --rm app projectproject rebuild-ticket-index`.
