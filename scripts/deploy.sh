#!/usr/bin/env sh
# Deploy: push into the working tree on the server (receive.denyCurrentBranch=updateInstead)
# and rebuild the stack. .env lives only on the server and never enters git.
set -eu

# Git remote and SSH host of the server: from the environment or from the untracked .deploy.env.
[ -f .deploy.env ] && . ./.deploy.env
REMOTE=${DEPLOY_REMOTE:?set DEPLOY_REMOTE (git remote of the server) in .deploy.env}
HOST=${DEPLOY_HOST:?set DEPLOY_HOST (ssh host of the server) in .deploy.env}
DIR=${DEPLOY_DIR:-server/sites/npm-monitor}

# Every check of the project first (needs the development database and a browser);
# DEPLOY_SKIP_CHECK=1 deploys without it.
[ "${DEPLOY_SKIP_CHECK:-0}" = 1 ] || npm run check

git push "$REMOTE" HEAD:main

# The server limits how often a new SSH connection may be opened, so everything after the
# push goes through one connection.
#
# DEPLOY_PREBUILT=1: build the dashboard bundle here and send it in the same connection; the
# image then installs no development package on the server.
#
# The image is tagged with the commit it is built from. After the start, images of older
# deployments are removed except the previous one, which stays for a rollback:
#   IMAGE_TAG=<previous commit> docker compose -f compose.prod.yml up -d
# The current image also gets the tag `local`, the default of the Compose file, so a command
# typed on the server without IMAGE_TAG uses the running version.
TAG=$(git rev-parse --short HEAD)
START="export COMPOSE_FILE=compose.prod.yml IMAGE_TAG=$TAG && docker compose up -d --build --remove-orphans && docker compose ps && docker tag npm-monitor:$TAG npm-monitor:local && (docker images npm-monitor --format '{{.Tag}}' | grep -v '^local$' | tail -n +3 | xargs -r -I{} docker rmi npm-monitor:{} || true)"

if [ "${DEPLOY_PREBUILT:-0}" = 1 ]; then
  npm run build:web
  tar -C src/web/static/dist -cf - . | ssh "$HOST" "cd $DIR && rm -rf web-dist && mkdir web-dist && tar -C web-dist -xf - && export WEB_BUNDLE=prebuilt && $START"
else
  ssh "$HOST" "cd $DIR && export WEB_BUNDLE=build && $START"
fi
