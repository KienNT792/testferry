#!/bin/sh
# Builds and pushes the image of the tests. MAVEN_SETTINGS may name a settings.xml for a private repository.
. "$(dirname "$0")/env.sh"
export DOCKER_BUILDKIT=1
set -- -f "@dockerfile@" -t "$TESTS_IMAGE" .
[ -z "${MAVEN_SETTINGS:-}" ] || set -- --secret "id=maven,src=$MAVEN_SETTINGS" "$@"
docker build "$@"
docker push "$TESTS_IMAGE"
