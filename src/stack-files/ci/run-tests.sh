#!/bin/sh
# Runs in the container of the tests.
@command@
code=$?
# The report comes from the results, also when a test failed.
@report@
echo "$code" >/tmp/tests.exit
# test.sh copies the report and then creates this file. Without it the pod ends after five minutes.
i=0
while [ ! -f /tmp/report.collected ] && [ "$i" -lt "${REPORT_WAIT:-300}" ]; do
  sleep 1
  i=$((i + 1))
done
exit "$code"
