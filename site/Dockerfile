# The two images of a country site that the borrower API's own (Dockerfile.api) doesn't cover.
#   web    the app's pages, and the one door in front of everything (Caddy)
#   tools  builds and updates the database, writes the pages' public settings

FROM node:24-trixie-slim AS pages
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor ./vendor
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY . .
RUN npm run build

FROM caddy:2.11-alpine AS web
COPY site/Caddyfile /etc/caddy/Caddyfile
COPY site/mail /srv/mail
COPY --from=pages /app/dist /srv/app
# Written by `tools` below, which is not root: a new volume takes its owner from here.
RUN mkdir -p /srv/settings && chown 1000:1000 /srv/settings

FROM node:24-trixie-slim AS tools
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-psycopg2 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY scripts ./scripts
COPY supabase ./supabase
COPY site/setup.py ./site/setup.py
RUN mkdir -p /settings && chown node:node /settings
USER node
ENTRYPOINT ["python3", "site/setup.py"]
