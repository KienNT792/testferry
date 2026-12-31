#!/bin/sh
# Installs the release of this build and waits until every part is ready.
. "$(dirname "$0")/env.sh"
: "${SERVICE_IMAGE:?Set SERVICE_IMAGE to the image of the service under test}"
connect
if ! helm install "$RELEASE" "$CHART" --namespace "$NAMESPACE" --wait --timeout "${INSTALL_TIMEOUT:-15m}" \
  --set "service.image=$SERVICE_IMAGE" --set "tests.image=$TESTS_IMAGE"; then
  echo "The release is not ready. State of its parts:"
  kubectl --namespace "$NAMESPACE" get pods -l "app.kubernetes.io/instance=$RELEASE" || true
  kubectl --namespace "$NAMESPACE" get events --sort-by=.lastTimestamp | grep "$RELEASE" | tail -n 30 || true
  for part in @deployments@; do
    echo "--- $part"
    kubectl --namespace "$NAMESPACE" logs "deployment/$RELEASE-$part" --all-containers --tail=60 || true
  done
  exit 1
fi
