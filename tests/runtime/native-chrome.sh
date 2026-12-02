#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm --filter @shadow-mind/shared build
pnpm --filter @shadow-mind/server build
SHADOW_MIND_TEST_EXTENSION_OUT_DIR=.output/native VITE_ENABLE_MEDIA=true VITE_SERVER_PORT=3000 \
  pnpm --filter @shadow-mind/extension exec wxt build --mode test --level error
node tests/native/chrome.ts "$@"
