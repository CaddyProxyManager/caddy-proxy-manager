#!/bin/sh
# Takes a 3.x install to 4.0 before anything else starts, then exits. docker-compose.yml runs it
# ahead of every start, so each step finds out for itself whether there is anything left to do.
set -eu

STEPS=/usr/local/lib/cpm4-upgrade

# First, and fatal: postgres cannot start on what a failure here leaves.
"$STEPS/postgres-19.sh"
"$STEPS/sqlite.sh"
"$STEPS/compose-override.sh"
