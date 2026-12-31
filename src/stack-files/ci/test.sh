#!/bin/sh
# Waits for the Job of the tests, copies the report and the logs, and returns the result of the tests.
. "$(dirname "$0")/env.sh"
connect
k() { kubectl --namespace "$NAMESPACE" "$@"; }
pod=$(k get pod -l "job-name=$RELEASE-tests" -o "jsonpath={.items[0].metadata.name}")
rm -rf "$REPORT"
mkdir -p "$REPORT"

# The container stays alive after the tests until the report is copied.
until code=$(k exec "$pod" -c tests -- cat /tmp/tests.exit 2>/dev/null) && [ -n "$code" ]; do
  phase=$(k get pod "$pod" -o "jsonpath={.status.phase}")
  case "$phase" in
    Failed | Succeeded)
      echo "The tests ended without a report ($phase)"
      k logs "$pod" --all-containers --tail=100 || true
      exit 1
      ;;
  esac
  sleep 5
done
k logs "$pod" -c tests >"$REPORT/tests.log" || true
for part in @deployments@; do k logs "deployment/$RELEASE-$part" --all-containers >"$REPORT/$part.log" || true; done
k exec "$pod" -c tests -- sh -c '
  mkdir -p /tmp/report
  for d in target/surefire-reports target/failsafe-reports target/site/serenity build/test-results build/reports; do
    [ ! -d "$d" ] || cp -r "$d" /tmp/report/
  done
  tar cf - -C /tmp/report .' | tar xf - -C "$REPORT"
k exec "$pod" -c tests -- touch /tmp/report.collected || true
tail -n 40 "$REPORT/tests.log"
exit "$code"
