#!/bin/bash
# Where secrets went and what the payment gate decided. Names, hosts, amounts; never a value.
set -uo pipefail
cd "$(dirname "$0")/../.."
echo "== credentials stored (names only)"
autobrowse creds list
echo
echo "== last 10 secret uses"
autobrowse creds audit --last 10
echo
echo "== last 10 gate decisions"
autobrowse spend --last 10
