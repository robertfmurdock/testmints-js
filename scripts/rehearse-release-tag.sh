#!/usr/bin/env bash
set -euo pipefail

# Rehearse release:tag on any branch so Tagger configuration problems fail the
# check instead of failing after npm publish.
branch="$(git branch --show-current)"
npx --no-install tagger tag --dry-run=true --version 0.0.0-rehearsal \
	--release-branch="${branch:-HEAD}" --allow-detached-head=true
