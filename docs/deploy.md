# Deploy — Proxmox VM with auto-redeploy

How ProjectProject is hosted on a homelab Proxmox box. The pipeline:

```
push to main
   ↓
GitHub Actions `ci` runs check + tests, then pushes
ghcr.io/<owner>/projectproject-{app,web}:{sha-<short>,main}
   ↓
`nightly` workflow (hourly, gated) promotes the tip of main as :nightly
   ↓
`stable` workflow (manual) promotes a soaked nightly as :vYYYY.MM.DD, :stable, :latest
   ↓
each instance pulls the channel its IMAGE_TAG names
   ↓
docker compose runs `migrations`, then recreates `app` + `web`
   ↓
nginx-proxy-manager continues to forward your public hostname → `web` :8080
```

Channels are image tags. `main` is every green push, `nightly` is `main`
promoted at most once per `NIGHTLY_MIN_GAP_HOURS` (repository variable, default
2), `stable` and `latest` are a nightly promoted by hand. Promotion preserves
CI's application layers and stamps the backend image's `APP_VERSION` and OCI
version label with the release tag. This changes the backend image digest,
but does not rebuild application code. The web image is retagged unchanged.
Bug reports therefore identify the installed nightly or stable release;
`main` builds retain their commit SHA. See [Releasing](#releasing).

No SSH from CI to the homelab. No public ports on the homelab beyond what NPM
already exposes. Image tags are immutable per commit (`sha-<short>`) so
rollbacks are one env var away.

---

## One-time setup

### 1. Create a Proxmox VM

A small Debian / Ubuntu VM is fine. Suggested baseline:

- 2 vCPU
- 2 GB RAM (1 GB works for low load)
- 16 GB disk (more if `data/` will hold many projects)
- Network bridge to your LAN so NPM can reach it

Install Docker + Compose v2. The official `get.docker.com` script is the
fastest path:

```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# log out and back in for the group to apply
```

### 2. Lay out `/srv/projectproject` on the VM

```sh
sudo mkdir -p /srv/projectproject/data
sudo chown -R $USER:$USER /srv/projectproject
```

Then drop in the compose file and the `.env`:

```sh
cd /srv/projectproject
curl -O https://raw.githubusercontent.com/<owner>/projectproject/main/docker-compose.prod.yml
mv docker-compose.prod.yml compose.yaml
# fetch the env template:
curl -O https://raw.githubusercontent.com/<owner>/projectproject/main/.env.production.example
mv .env.production.example .env
```

Edit `.env` and fill in:

- `IMAGE_OWNER` — your GitHub username/org (lowercase).
- `POSTGRES_PASSWORD` — a strong random string.
- `BETTER_AUTH_SECRET` — `openssl rand -hex 32`. Required: the backend won't start without it.
- `BETTER_AUTH_URL` — the public HTTPS URL you'll point at this VM.
- `INSTANCE_ADMINS` — optional, comma-separated emails of the people who run this instance. They get a Server admin page (account menu → Server admin) listing every account on the server, once their email is verified. It's read at startup: after changing it, recreate the container with `docker compose up -d` (a plain `restart` keeps the old environment).
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — from your GitHub OAuth app. Sign-in with GitHub is off until both are set.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — optional, from a Google OAuth client. Redirect URI: `https://<your-public-host>/api/auth/callback/google`.
- `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` / `MICROSOFT_TENANT_ID` — optional, from a Microsoft Entra ID app registration. Redirect URI (Web platform): `https://<your-public-host>/api/auth/callback/microsoft`. `MICROSOFT_TENANT_ID` defaults to `common`; set your tenant ID to allow only your organization. Under _Token configuration_, add the `xms_edov` optional ID token claim: without it Microsoft emails count as unverified, so those users can't accept invites or sign in to an account that already exists.
- `USER_SECRET_ENCRYPTION_KEY` — `openssl rand -base64 32`. Encrypts stored credentials, including GitHub App keys.
- `BOOTSTRAP_ORG_SLUG` / `BOOTSTRAP_ORG_NAME` — the first organization to create.
- `BOOTSTRAP_OWNER_EMAIL` / `BOOTSTRAP_OWNER_NAME` / `BOOTSTRAP_OWNER_USERNAME` — the initial owner identity. Use the same email and username as the GitHub account that will sign in.
- `USER_SECRET_ENCRYPTION_KEY` — a base64-encoded 32-byte key that encrypts saved integration, email and storage credentials. Generate with `openssl rand -base64 32`.

The GitHub OAuth app's "Authorization callback URL" must be:

```
https://<your-public-host>/api/auth/callback/github
```

GitHub Apps are not configured on the deployment. An org owner or admin adds
one under **Settings → Integrations → GitHub → Add GitHub App**, which creates
the App on GitHub with the right permissions, callback URLs and webhook, and
stores its credentials encrypted. Each App is then installed on the GitHub
accounts whose repositories projects should connect.

The App's webhook points at:

```txt
https://<your-public-host>/api/integrations/github/webhook
```

Deployments that still set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`,
`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_INSTALL_URL`
and `GITHUB_APP_WEBHOOK_SECRET` have that App imported once at startup into
every organization that already has a GitHub connection. The import needs
`USER_SECRET_ENCRYPTION_KEY`; without it existing connections stop working
until the key is set and the backend restarts. Remove the `GITHUB_APP_*`
variables after the first successful start on this version.

### 3. First boot

```sh
cd /srv/projectproject
docker compose pull
docker compose up -d
docker compose logs -f app
```

You should see the backend listening on `:3000` (inside the compose network)
and `web` exposing `:8080` on the VM.

### 4. Rebuild the ticket index

The backend checks the `ticket_index` table against the markdown tickets on
every start and rebuilds any project that is out of date, so this step is
optional. To force a full rebuild:

```sh
cd /srv/projectproject
docker compose run --rm app bun packages/backend/scripts/rebuild-ticket-index.ts
```

### 5. Bootstrap the first organization

ProjectProject does not expose a public "first user creates the org" flow.
After migrations have run, create the configured org and owner membership
from the VM:

```sh
cd /srv/projectproject
docker compose run --rm app bun packages/backend/scripts/bootstrap-org.ts
```

The command is repeat-safe. Re-running it reports the existing org, owner,
and membership instead of creating duplicates. After bootstrap, the owner signs
in with the configured email (magic link, Google or Microsoft), then invites teammates
from org settings. No email is sent: the magic link appears in the backend log
as a `[magic-link] email=... url=...` line (`docker compose logs app`).
Invited users open their invite link (or `/welcome`), sign in with the
invited email, and land inside the org. Connecting a personal GitHub account
for branch automation happens later, from the profile page.

### 6. nginx-proxy-manager

Add a Proxy Host in NPM:

- **Domain:** `projectproject.example.com`
- **Forward Hostname / IP:** the VM's IP
- **Forward Port:** `8080` (or whatever `WEB_PORT` you chose in `.env`)
- **Block Common Exploits:** on
- **Websockets Support:** off (we don't use them yet)
- **SSL:** Request a Let's Encrypt cert; force SSL.

Set the same Forward Hostname for HTTPS that you put in `BETTER_AUTH_URL`.
Keep response buffering disabled for `/api/orgs/:orgSlug/projects/:slug/tickets/events` on the outer proxy by honoring `X-Accel-Buffering: no` or setting `proxy_buffering off` for that route.

Project imports upload one archive of up to 2 GiB to `/api/orgs/<org>/project-imports`. The image's nginx allows that on this route only; if a proxy in front (NPM or another) caps request bodies, raise its limit for this host too, for example `client_max_body_size 2g;` in the Proxy Host's custom nginx configuration.

### Optional: the component gallery

The `gallery` service serves the design system's component gallery
(`packages/ui/gallery`) as a public static site. It has no backend and no
login, and it follows the `main` tag whatever `IMAGE_TAG` says, so it always
shows the latest components. Watchtower updates it like `web`.

1. Start it: `docker compose up -d gallery`. It listens on `GALLERY_PORT`
   (default `8081`).
2. Add an NPM Proxy Host for its own hostname, for example
   `ui.example.com`, forwarding to the VM's IP on `8081`, with a
   Let's Encrypt cert and SSL forced. The gallery expects to sit at the root
   of a hostname, not under a path.

Each page is also served as Markdown (`/components/badge.md`), indexed by
`/llms.txt`, so AI tools can read the design system from the same host.

### 7. Verify auto-redeploy

Push any change to `main` (e.g. a comment in a README). Within 5–10
minutes, Watchtower pulls the new tag and recreates `app` and `web`. Tail
its logs to confirm:

```sh
docker compose logs -f watchtower
```

---

## Rollback

Image tags include `sha-<short>` for every commit. To pin to an earlier
build:

```sh
# in /srv/projectproject/.env
IMAGE_TAG=sha-abc1234

# then
docker compose up -d
```

Disable Watchtower while pinned, or it'll roll you forward to `latest` on
the next poll:

```sh
docker compose stop watchtower
```

When you want to re-track the channel:

```sh
# set IMAGE_TAG back to stable (or nightly) in .env
docker compose up -d
docker compose start watchtower
```

Rollback across a migration is only safe when the migrations between the two
tags are additive. Keep schema changes expand/contract across one stable
release so the previous tag can always run against the current database.

---

## Releasing

- **Nightly** (`.github/workflows/nightly.yml`) runs hourly. It publishes when
  `main` is ahead of the last nightly and that nightly is older than
  `NIGHTLY_MIN_GAP_HOURS`. Set the variable to `0` for a nightly per push.
  Run it with `force` to publish regardless of the gap. The version is the
  build date in Amsterdam time plus the run number, as
  `vYYYY.MM.DD-nightly.<run>`, published as a GitHub prerelease whose notes
  are the merged pull request titles, grouped by their `feat`/`perf`/`fix`
  prefix (other prefixes are left out).
- **Stable** (`.github/workflows/stable.yml`) is a manual dispatch from `main`.
  It takes the newest nightly older than `STABLE_MIN_SOAK_HOURS` (default 2),
  promotes that nightly's images as `vYYYY.MM.DD`, `stable` and `latest`, and
  publishes a GitHub Release whose notes are the changesets (`.changeset/`)
  added since the previous stable. The version
  is the nightly's build date, not the promotion date, so the nightly you
  tested and the stable you ship carry the same date. A second stable from the
  same build day gets `.2`, then `.3`. Pass `ref` to ship an explicit commit as
  a hotfix; it is versioned by its commit date. The workflow refuses a release
  that is not ahead of the previous stable or would sort before it.
- **Changelog in the app.** Both channels run `.github/scripts/changelog.ts`,
  which writes `changelog.json` (this release plus the channel's last 29),
  bakes it into the app image at `/app/changelog.json` and attaches it to the
  release, where the next release of the channel picks it up. The backend
  serves it at `/api/changelog` (`CHANGELOG_PATH` overrides the path), and the
  sidebar's "What's new" card shows the releases since the one a person last
  dismissed.
- Point the homelab at `IMAGE_TAG=nightly` and production at `IMAGE_TAG=stable`.
  A box that should follow every merge uses `IMAGE_TAG=main`.
- **The `pp` CLI** ships with both channels. The nightly builds `pp` for macOS
  (arm64, x64) and Linux (arm64, x64) from the commit it promotes
  (`.github/scripts/build-cli.sh`) and attaches the gzipped binaries,
  `SHA256SUMS` and `install.sh` to its prerelease. Stable copies those exact
  files onto its release, so the `pp` you ship is the one that soaked; a hotfix
  without a nightly builds them from its commit. `pp --version` therefore shows
  the nightly it was built as.

### Installing `pp` from a server

Every server serves an installer at `/api/cli/install.sh`. People install the
CLI that matches it, sign in to it, and choose their default org and project,
with one line in Terminal:

```sh
curl -fsSL https://pp.example.com/api/cli/install.sh | sh
```

The server finds the GitHub release whose commit equals its own `APP_VERSION`
(stable before nightly, cached for ten minutes) and pins the installer to it.
A server running a commit that was never released, such as a `main` or
`sha-` image, installs the latest stable instead. `pp` sends its tool catalog
version with every call and the server refuses a mismatch with a message to
run `pp upgrade`, so a drifted install never runs the wrong tools. See
`apps/cli/README.md` for everything else.

---

## Private image notes

The GitHub Actions workflow pushes to `ghcr.io/<owner>/projectproject-{app,web}`.
Public visibility is per-package:

1. After the first successful CI run, go to your GitHub profile → Packages.
2. For each of `projectproject-app` and `projectproject-web`, open
   _Package settings → Change visibility → Public_.

If you'd rather keep them private, create a Personal Access Token
(`read:packages` scope), and set up Docker auth on the VM:

```sh
echo "<PAT>" | docker login ghcr.io -u <owner> --password-stdin
```

That writes `~/.docker/config.json`. To let Watchtower use the same
credentials, either uncomment the docker-config bind-mount in
`compose.yaml` and copy the file to `/srv/projectproject/docker-config.json`,
or run Watchtower under a user whose `~/.docker/config.json` is the same
file.

---

## Troubleshooting

**The app starts before Postgres is ready.**
The `migrations` service has `depends_on: postgres` with
`condition: service_healthy`. If you see migrations crashing on connect,
inspect Postgres' health: `docker compose ps postgres`.

**Watchtower never picks up new images.**
Check the labels: only services with `com.centurylinklabs.watchtower.enable=true`
are watched (we set this on `app` and `web`). `WATCHTOWER_LABEL_ENABLE`
must be `"true"`. Verify with `docker compose logs watchtower`.

**OAuth callback fails after deploy.**
`BETTER_AUTH_URL` in `.env` must match the public HTTPS hostname _exactly_,
including the scheme (`https://`). The GitHub OAuth app's callback URL must
be `<BETTER_AUTH_URL>/api/auth/callback/github`.

**Migrations keep running on every redeploy.**
That's intended — Drizzle's `migrate` is idempotent. Each migration is
applied once based on its name; subsequent runs no-op.

## IGNE deployment: TLS and image-owned routes

`pp.igne.nl` runs on a DigitalOcean VM and terminates origin TLS in the frontend
container. Its host-mounted `/srv/projectproject/nginx/default.conf` defines
the HTTP redirect and HTTPS server, loads certificates from `/etc/nginx/certs`, sets the static root to
`/usr/share/nginx/html`, and includes `/etc/nginx/app.locations` inside the HTTPS
server block.

Application routes and backend upstream settings belong to the image: `docker/nginx.locations` is copied to `/etc/nginx/app.locations` and `docker/nginx.upstream.conf` is copied to `/etc/nginx/conf.d/upstream.conf` (defining the keepalive `pp_app` upstream used by `app.locations`). Both the default HTTP server and the IGNE HTTPS server use those files. Mount only `/etc/nginx/conf.d/default.conf` (not the whole `/etc/nginx/conf.d` directory) and do not mount a host copy of `app.locations`; otherwise host mounts would hide upstream or routing changes shipped in later images, including OAuth discovery routes. `app.locations` also sets caching: hashed `/assets/` files are `public, immutable` for a year, and `index.html` (which names the current build's assets and carries its build id) is `no-cache`, so a deploy reaches browsers on their next load while unchanged assets stay cached.

### One-time migration of existing IGNE containers

Only perform this after an image containing `docker/nginx.locations` has been
published. The old image does not provide the include on its own.

1. Back up `/srv/projectproject/compose.override.yaml` and
   `/srv/projectproject/nginx/`.
2. Pull the new web image and verify it contains `/etc/nginx/app.locations`.
3. Remove this volume from the host's `compose.override.yaml`:

   ```yaml
   - /srv/projectproject/nginx/app.locations:/etc/nginx/app.locations:ro
   ```

   Keep the TLS `default.conf` and certificate mounts. The host's `default.conf`
   must still include `/etc/nginx/app.locations` inside its HTTPS server block.
4. Validate the merged configuration using the new image and recreate only web:

   ```sh
   cd /srv/projectproject
   docker compose pull web
   docker compose run --rm --no-deps web nginx -t
   docker compose up -d --no-deps web
   docker compose exec web nginx -t
   ```

5. Verify `https://pp.igne.nl/.well-known/oauth-protected-resource/mcp` returns
   `application/json` with resource `https://pp.igne.nl/mcp`, authorization-server
   discovery returns JSON, `/mcp` returns an authentication challenge without a
   token, and the frontend still loads.

Watchtower updates images, not host-mounted configuration. This one-time mount
removal allows future route updates to travel with the image. To roll back to an
older image without the include, restore the backed-up volume mount as well.

### Updating Nginx

The web image uses Nginx 1.30.7. Before merging an Nginx upgrade, pause
Watchtower on each instance so it cannot deploy the image before validation:

```sh
cd /srv/projectproject
docker compose stop watchtower
```

Record the currently deployed web image's `sha-<short>` release tag for rollback
and back up the IGNE TLS configuration and Compose override. Once the new image
is published, substitute its release tag below. The existing app must be running
so Nginx can resolve its upstream during the configuration check.

```sh
release_tag=sha-REPLACE_WITH_NEW_RELEASE
IMAGE_TAG=$release_tag docker compose pull web
IMAGE_TAG=$release_tag docker compose run --rm --no-deps web nginx -v
IMAGE_TAG=$release_tag docker compose run --rm --no-deps web nginx -t
```

Expect Nginx 1.30.7 and a successful configuration check. On IGNE this checks
the actual mounted TLS configuration and certificates. Only then deploy:

```sh
IMAGE_TAG=$release_tag docker compose up -d --no-deps web
docker compose exec web nginx -t
docker compose ps web
```

Verify HTTPS, sign-in, a frontend deep link, uploads, and the OAuth/MCP checks
above through the public hostname. If validation fails, keep Watchtower stopped
and repeat the pull and `up` commands with the previous release tag. After a
successful rollout, resume Watchtower only when ready to resume automatic
updates for both app and web; restore the usual `IMAGE_TAG` selection with
`docker compose up -d --no-deps web`, then `docker compose start watchtower`.

This updates ProjectProject's web container. Nginx Proxy Manager is a separate
installation and needs its own upgrade on the Proxmox deployment.

## Organization email connections

Organization owners and admins can configure an outgoing SMTP provider under
**Organization settings → Email**. Each organization has its own connection.
The backend uses `USER_SECRET_ENCRYPTION_KEY` (the existing base64-encoded
32-byte secret encryption key) to encrypt saved SMTP passwords. Keep this key
stable and back it up alongside the database; changing it makes existing
credentials unreadable.

Enter the provider's host, port, username, password or API key, and sender
address. Choose TLS for an immediately encrypted connection (commonly port 465)
or STARTTLS for a required encryption upgrade (commonly port 587). The sender
must be permitted by the provider. For Postmark, use a dedicated SMTP token's
access key and secret; for Resend, use `resend` as the username and an API key
as the password.

Save settings, then use **Send test email** to send to your account email.
A successful test means the provider accepted the message, not that it reached
the inbox. Editing settings clears the previous test result. Leave the password
blank when editing to retain it; changing the host, port, or username requires
entering it again. Disconnecting deletes the configuration and credentials.

The backend only connects to public addresses. Hosts that resolve to loopback,
private, link-local, or other reserved ranges are refused, so an SMTP relay on
the local network cannot be used. When a host has several public addresses, the
test tries each in turn until one accepts the connection.

This configuration currently supports connection testing only. Authentication
emails, invitations, and notifications are not yet routed through it.

## Feedback and bug reports

Every install shows **Send feedback** in the sidebar. Reports are saved in a
local outbox and forwarded in the background to `FEEDBACK_TARGET_URL`, which
defaults to the ProjectProject maintainers' instance
(`https://projectproject.missler.xyz`). Delivery retries with backoff for about
two days when the target is down or rate-limiting, so a report is never lost to a
short outage.

- **Send to your own instance:** set `FEEDBACK_TARGET_URL` to its public URL.
- **Turn sending off:** set `FEEDBACK_SENDING_ENABLED=false`. The sidebar entry
  disappears and nothing leaves the install.

Each report carries the sender's name and email, the install's
`BETTER_AUTH_URL` and `APP_VERSION`, the page it was sent from, and the browser
user agent.

### Attachments

Users can attach up to 5 files of 10 MB each (images, PDF, text, archives) when
their organization has storage connected under **Organization settings →
Storage**; otherwise the paperclip is hidden. Files are kept in the sender's own
storage until the report is delivered, then deleted. Uploads that never get
sent are cleaned up after a day.

### Receiving reports

To accept reports from other installs, set `FEEDBACK_INTAKE_ENABLED=true`. The
public endpoint `POST /api/feedback/intake` then files each report as a `bug` or
`feat` ticket, written by a "Feedback" bot user that cannot sign in and does not
appear in member lists. Tickets go into the project marked `system: feedback` in
its frontmatter inside `FEEDBACK_INTAKE_ORG` (default `BOOTSTRAP_ORG_SLUG`); the
first report creates it as "Feedback & bug reports" (`FEEDBACK_INTAKE_PROJECT_NAME`,
key `FEEDBACK_INTAKE_PROJECT_KEY`), owned by the org's owner. Renaming the
project is fine; the frontmatter marker is what identifies it.

Attachments are stored in the receiving organization's storage. Without
storage, or when a file is rejected, the ticket is still filed and lists the
files that couldn't be stored. A report delivered twice is filed once.

The endpoint allows 30 reports per client IP per hour. Behind
nginx-proxy-manager plus the bundled nginx, set `TRUSTED_PROXY_HOPS=2` so the
limit applies to the real client rather than the proxy. That setting trusts the
address nginx-proxy-manager adds, so `WEB_PORT` must only be reachable from
nginx-proxy-manager: bind it to loopback when both run on the same host, or
firewall it to the proxy's address. A caller that can reach `WEB_PORT`
directly could otherwise choose the address it is rate-limited under.
