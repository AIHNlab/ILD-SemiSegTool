# syntax=docker/dockerfile:1
# Stage 1: build the OHIF viewer (with the monai-label extension) from source.
# Built in layers so a code change doesn't redo everything:
#   - the packages are installed from the package.json files + yarn.lock only,
#     so that (slowest) step is reused until a dependency actually changes;
#   - yarn's download cache and webpack's build cache are kept between builds
#     (cache mounts), so a reinstall or rebuild only redoes what changed.

# Just the files the package install needs (cheap, redone on every change; its
# output - and so the install below - only changes with the dependencies).
FROM docker.io/library/node:20-bullseye AS deps
WORKDIR /src
COPY viewer/ ./
RUN mkdir /deps \
 && find . -name package.json -not -path '*/node_modules/*' -exec cp --parents {} /deps/ \; \
 && cp -r yarn.lock lerna.json preinstall.js patches /deps/

FROM docker.io/library/node:20-bullseye AS ohif
WORKDIR /viewers
RUN corepack enable
COPY --from=deps /deps/ ./
RUN --mount=type=cache,target=/usr/local/share/.cache/yarn,sharing=locked \
    yarn config set workspaces-experimental true \
 && yarn install --frozen-lockfile --network-timeout 600000
COPY viewer/ ./
# 8 GB for webpack: the default heap ran out on some machines (failed builds).
RUN --mount=type=cache,target=/viewers/platform/app/node_modules/.cache,sharing=locked \
    cd platform/app \
 && NODE_OPTIONS=--max-old-space-size=8192 NODE_ENV=production APP_CONFIG=config/monai_label.js PUBLIC_URL=/ohif/ QUICK_BUILD=true yarn run build

# Stage 2: Caddy serves the built viewer and routes everything else.
FROM docker.io/library/caddy:2.10-alpine
COPY --from=ohif /viewers/platform/app/dist /srv/ohif
# A version on app-config.js's URL (index.html), new on every build: browsers
# that cached the file before the gateway sent Cache-Control (see Caddyfile)
# would otherwise keep using that old copy.
RUN sed -i "s#/ohif/app-config.js\"#/ohif/app-config.js?v=$(date +%s)\"#" /srv/ohif/index.html \
 && grep -q 'app-config.js?v=' /srv/ohif/index.html
COPY docker/gateway/Caddyfile /etc/caddy/Caddyfile
