#!/usr/bin/env bash
# Publish a pi-kaush package to npm via GitHub Actions OIDC.
#
# Usage:
#   make publish PACKAGE=pi-openai-compaction # patch bump
#   make publish PACKAGE=pi-verbatim-compaction # patch bump
#   make publish PACKAGE=pi-btw               # patch bump
#   make publish PACKAGE=pi-content-layout    # patch bump
#   make publish PACKAGE=pi-agent-mode        # patch bump
#   make publish PACKAGE=pi-inline-identifier # patch bump
#   make publish PACKAGE=pi-btw VERSION=0.2.0 # explicit version
#
# Prerequisites:
#   - jq, gh (authenticated), npm
#   - Clean git working tree (commit your code changes first)
#   - Package must already exist on npm with a trusted publisher configured.

set -euo pipefail

PACKAGE="${1:-}"
VERSION="${2:-}"

if [ -z "$PACKAGE" ]; then
  echo "Usage: make publish PACKAGE=<package-name> [VERSION=<x.y.z>]" >&2
  echo "Known packages: decision-compaction, firefox-agent-core, pi-firefox, pi-agent-mode, pi-better-read-edit, pi-browser, pi-btw, pi-content-layout, pi-double-paste, pi-footer-minimal, pi-inline-identifier, pi-intercom-hotkey, pi-model-profiles, pi-response-style, pi-simple-subagents, pi-tool-call-markers, pi-verbatim-compaction, pi-welcome-screen" >&2
  exit 1
fi

case "$PACKAGE" in
  firefox-agent-core|decision-compaction) DIR="packages/$PACKAGE" ;;
  *) DIR="extensions/$PACKAGE" ;;
esac
PKG_FILE="$DIR/package.json"

if [ ! -f "$PKG_FILE" ]; then
  echo "Error: $PKG_FILE not found." >&2
  exit 1
fi

# --- Pre-flight checks ------------------------------------------------------

if [ -n "$(git status --porcelain)" ]; then
  echo "Error: Working tree is not clean. Commit or stash changes first." >&2
  git status --short >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "Error: gh is not authenticated. Run: gh auth login" >&2
  exit 1
fi

git fetch origin main
if ! git merge-base --is-ancestor origin/main HEAD; then
  echo "Error: HEAD must contain the latest origin/main before publishing." >&2
  exit 1
fi

# The adapter must never be released before its declared core range exists.
if [ "$PACKAGE" = "pi-firefox" ]; then
  CORE_RANGE=$(jq -r '.dependencies["@pi-kaush/firefox-agent-core"]' "$PKG_FILE")
  if ! npm view "@pi-kaush/firefox-agent-core@$CORE_RANGE" version --json; then
    echo "Error: publish firefox-agent-core for $CORE_RANGE before pi-firefox." >&2
    exit 1
  fi
fi

# Consumers require a compatible published decision-compaction package.
if [ "$PACKAGE" = "pi-btw" ] || [ "$PACKAGE" = "pi-verbatim-compaction" ]; then
  COMPACTION_RANGE=$(jq -r '.dependencies["@pi-kaush/decision-compaction"]' "$PKG_FILE")
  if ! npm view "@pi-kaush/decision-compaction@$COMPACTION_RANGE" version --json; then
    echo "Error: publish decision-compaction for $COMPACTION_RANGE before $PACKAGE." >&2
    exit 1
  fi
fi

# --- Resolve version --------------------------------------------------------

PKG_NAME=$(jq -r '.name' "$PKG_FILE")
CURRENT=$(jq -r '.version' "$PKG_FILE")

if [ -n "$VERSION" ]; then
  NEW_VERSION="$VERSION"
else
  IFS='.' read -r major minor patch <<<"$CURRENT"
  NEW_VERSION="$major.$minor.$((patch + 1))"
fi

if [ "$CURRENT" = "$NEW_VERSION" ]; then
  echo "Error: $PKG_NAME is already at $NEW_VERSION." >&2
  exit 1
fi

echo "Publishing $PKG_NAME: $CURRENT -> $NEW_VERSION"

# --- Bump, check, commit, push, release -------------------------------------

tmp=$(mktemp)
jq --arg v "$NEW_VERSION" '.version = $v' "$PKG_FILE" >"$tmp" && mv "$tmp" "$PKG_FILE"

npm run build --workspace @pi-kaush/decision-compaction
npm run check

TAG="$PACKAGE-v$NEW_VERSION"
git add "$PKG_FILE"
git commit -m "release: $PKG_NAME@$NEW_VERSION"
# Publish the checked-out commit even when running from a clean Graft branch.
# A concurrent origin/main update still fails safely as a non-fast-forward push.
git push origin HEAD:main

gh release create "$TAG" \
  --target main \
  --title "$TAG" \
  --notes "Release $PKG_NAME@$NEW_VERSION" \
  --latest

echo "Waiting for the publish workflow for $TAG..."
RUN_ID=""
for attempt in {1..60}; do
  if ! RUN_ID=$(gh run list --workflow publish.yml --event release --branch "$TAG" --json databaseId --jq '.[0].databaseId // empty'); then
    echo "Error: could not find publish workflow runs for $TAG." >&2
    exit 1
  fi
  [ -n "$RUN_ID" ] && break
  if [ "$attempt" -lt 60 ]; then sleep 10; fi
done

if [ -z "$RUN_ID" ]; then
  echo "Error: timed out waiting for the publish workflow for $TAG. The release was created; check GitHub Actions." >&2
  exit 1
fi

echo "Watching publish workflow run $RUN_ID for $TAG..."
if ! gh run watch "$RUN_ID" --exit-status; then
  echo "Error: publish workflow run $RUN_ID for $TAG failed or could not be watched. Check GitHub Actions." >&2
  exit 1
fi

# npm says a new version "may take a few minutes to become available".
echo "Verifying $PKG_NAME@$NEW_VERSION on npm (up to 5 minutes)..."
for attempt in {1..30}; do
  if npm view "$PKG_NAME@$NEW_VERSION" version --prefer-online >/dev/null 2>&1; then
    echo "Done. Release $TAG published and verified on npm as $PKG_NAME@$NEW_VERSION."
    exit 0
  fi
  if [ "$attempt" -lt 30 ]; then sleep 10; fi
done

echo "Error: timed out verifying $PKG_NAME@$NEW_VERSION on npm after the publish workflow succeeded. The publish likely worked; recheck with: npm view $PKG_NAME@$NEW_VERSION version --prefer-online" >&2
exit 1
