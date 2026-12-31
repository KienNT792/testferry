#!/bin/sh
# Runs in the test container. The pod is gone after the build, so the report travels in the log.
mvn -B test '-Dtest=*Test,!**/legacy/**'
code=$?
echo REPORT-BEGIN
tar czf - target/surefire-reports | base64
echo REPORT-END
exit $code
