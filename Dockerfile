# syntax=docker/dockerfile:1
#
# The Delta web app, for hosting it next to your own Delta server: one container that serves static files as plain HTTP on
# port 8080. It takes any Host, needs no settings, doesn't run as root and works with a read-only root file system.
# A proxy with HTTPS goes in front of it, on the same domain as the server (docs/SERVERS.md, "Hosting the web app").

################################################################################
# Build the files. They are the same for every processor, so this always runs on the machine's own.
# node:24-alpine
FROM --platform=$BUILDPLATFORM node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /src

# Dependencies first, so they are kept between source changes. The version of pnpm is the one in package.json.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm \
    corepack enable && pnpm config set store-dir /pnpm && pnpm install --frozen-lockfile

COPY . .
# `self`: the app talks to the domain it is served from and to nothing else
RUN DELTA_SERVERS=self pnpm build

################################################################################
# nginx:stable-alpine-slim
FROM nginx@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682
LABEL org.opencontainers.image.source="https://github.com/DeltaApp/DeltaApp" org.opencontainers.image.licenses="MIT"
COPY --from=build /src/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /src/build /srv

USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
# without the image's own start script: it would rewrite files, and there is nothing to set
ENTRYPOINT ["nginx", "-g", "daemon off;"]
CMD []
