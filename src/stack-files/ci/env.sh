# Settings of all scripts in this folder. The variables of the pipeline win.
set -eu
cd "$(dirname "$0")/@up@"
# BUILD_TAG is unique in Jenkins. The build number alone repeats in every branch.
if [ -z "${RELEASE:-}" ]; then
  : "${BUILD_TAG:?Set RELEASE, or run this in Jenkins}"
  RELEASE="@name@-$(printf %s "$BUILD_TAG" | cksum | cut -d ' ' -f 1)"
fi
NAMESPACE="${NAMESPACE:-@namespace@}"
TESTS_IMAGE="${TESTS_IMAGE:-@repository@:$RELEASE}"
CHART="@chart@"
REPORT="${REPORT:-component-test-report}"
EKS_CLUSTER="${EKS_CLUSTER:-@eksCluster@}"
EKS_REGION="${EKS_REGION:-@eksRegion@}"

connect() {
  [ -n "$EKS_CLUSTER" ] || return 0
  # A file for this build only, so that parallel builds do not switch the cluster of each other.
  KUBECONFIG="$PWD/.kubeconfig-$RELEASE"
  export KUBECONFIG
  [ -f "$KUBECONFIG" ] || aws eks update-kubeconfig --name "$EKS_CLUSTER" --region "$EKS_REGION" --kubeconfig "$KUBECONFIG" >/dev/null
}
