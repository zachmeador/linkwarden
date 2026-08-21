# Unraid test deployment (no image registry)

This setup builds Linkwarden directly from the public GitHub fork on the
Unraid server. The image stays in Unraid's local Docker image store. Nothing is
published to Docker Hub or GHCR.

## What you need

- An Unraid terminal with Docker Compose available. Native Compose support is
  not currently part of the standard Unraid WebGUI, so use the terminal or a
  Compose-management plugin.
- Enough temporary space and memory for the multi-stage Node/Rust/Chromium
  build. Subsequent builds reuse Docker's layer cache.
- Port 3000 available, or another port selected in `.env`.

## First install

Create a directory that will hold only the Compose definition and secrets:

```sh
mkdir -p /mnt/user/appdata/linkwarden-recursive/compose
cd /mnt/user/appdata/linkwarden-recursive/compose
```

Download the deployment files from the fork:

```sh
curl -fsSLo docker-compose.unraid.yml \
  https://raw.githubusercontent.com/zachmeador/linkwarden/codex/recursive-archiving/docker-compose.unraid.yml
curl -fsSLo .env \
  https://raw.githubusercontent.com/zachmeador/linkwarden/codex/recursive-archiving/.env.unraid.example
chmod 600 .env
```

Edit `.env`. At minimum, replace `YOUR_UNRAID_IP`, `POSTGRES_PASSWORD`, and
`NEXTAUTH_SECRET`. The example file includes commands for generating the two
secrets.

Validate, build from the fork, and start the two-container stack:

```sh
docker compose --env-file .env -f docker-compose.unraid.yml config
docker compose --env-file .env -f docker-compose.unraid.yml up -d --build
docker compose --env-file .env -f docker-compose.unraid.yml logs -f linkwarden
```

The first build can take a while because it compiles Monolith, builds the
Next.js app, and installs Chromium. On startup, the Linkwarden container runs
`prisma migrate deploy`, which creates the recursive-crawl tables before the web
app and worker start.

Open `http://YOUR_UNRAID_IP:3000`, create the first account, and start with a
depth-1 crawl capped at 10–25 pages. After the account exists, set
`NEXT_PUBLIC_DISABLE_REGISTRATION=true` in `.env` and recreate the app:

```sh
docker compose --env-file .env -f docker-compose.unraid.yml up -d
```

## Updating from the fork

`LINKWARDEN_GIT_REF` selects the branch, tag, or full commit used as the remote
Docker build context. To rebuild the current branch and recreate the app:

```sh
docker compose --env-file .env -f docker-compose.unraid.yml build --pull linkwarden
docker compose --env-file .env -f docker-compose.unraid.yml up -d
```

No image is pushed. Compose gives the result a project-local image name in
Unraid's Docker image store.

## What is Meilisearch?

Meilisearch is an optional search-index service used by Linkwarden for advanced
operators and full-text search across preserved page contents. It is not part
of archiving and is not required by recursive crawling.

This Unraid Compose file deliberately leaves `MEILI_MASTER_KEY` empty and does
not run a Meilisearch container. Linkwarden then searches PostgreSQL for link
titles, URLs, descriptions, and tag names. Meilisearch can be added later if
preserved-page full-text search becomes useful.

## Persistent data and backup

The default paths are:

- `/mnt/user/appdata/linkwarden-recursive/data` for archives and application
  files
- `/mnt/user/appdata/linkwarden-recursive/postgres` for the PostgreSQL database
- `/mnt/user/appdata/linkwarden-recursive/compose` for Compose and `.env`

Before upgrades, stop Linkwarden long enough to take a consistent database and
archive backup. At minimum, retain a PostgreSQL dump, the `data` directory, the
Compose file, and `.env`. Do not treat the locally built Docker image as a
backup; it can always be rebuilt from the selected Git ref.

## Useful checks

```sh
docker compose --env-file .env -f docker-compose.unraid.yml ps
docker compose --env-file .env -f docker-compose.unraid.yml logs --tail=200 linkwarden
docker compose --env-file .env -f docker-compose.unraid.yml exec linkwarden \
  sh -lc 'ps -ef | grep -E "next|worker"'
```

Recursive worker entries contain `[crawl JOB_ID page PAGE_ID]`. The first soak
test should verify a completed crawl, a canceled crawl, a failed-page retry, and
continued processing after restarting the Linkwarden container.
