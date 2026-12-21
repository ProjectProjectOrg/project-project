#!/bin/sh
set -e

projectproject migrate

exec "$@"
