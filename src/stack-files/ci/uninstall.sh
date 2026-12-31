#!/bin/sh
# Removes the release, also after a failed build.
. "$(dirname "$0")/env.sh"
connect
if helm status "$RELEASE" --namespace "$NAMESPACE" >/dev/null 2>&1; then
  helm uninstall "$RELEASE" --namespace "$NAMESPACE" --wait --timeout 5m
fi
rm -f ".kubeconfig-$RELEASE"
