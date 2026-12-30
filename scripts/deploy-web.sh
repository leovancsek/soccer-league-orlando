#!/usr/bin/env bash
# Deploys the web admin portal to Cloudflare Pages:
#   https://orlando-soccer-admin.pages.dev
# Needs CLOUDFLARE_API_TOKEN (scope: Account > Cloudflare Pages > Edit) in the
# environment. Never commit the token.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN first}"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-d5b69726d21c40f866f155cc605ae880}"
rm -rf dist-web
npx expo export --platform web --output-dir dist-web
# No 404.html in the output, so Pages serves index.html for every path
# (single-page app), which makes refreshing /Login or /AdminHome work.
npx -y wrangler@4 pages deploy dist-web --project-name orlando-soccer-admin --branch main --commit-dirty=true
