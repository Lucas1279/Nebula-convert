#!/bin/bash
# Mirror docs/ → ghpages/ for people who prefer a gh-pages branch instead of main /docs.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf ghpages
mkdir -p ghpages
cp -R docs/. ghpages/
echo "ghpages/ updated — deploy that folder to your Pages branch (or just use main + /docs)."
