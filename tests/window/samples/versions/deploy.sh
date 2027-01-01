#!/bin/sh
set -e

gizmo deploy --confirm --region us "$1"
gizmo status --json
