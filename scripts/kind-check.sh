#!/bin/bash
# System integration test of "stack write": writes the setup for the example, installs it in a real Kubernetes
# cluster (kind), runs the tests there and removes the release. Used by the CI job "cluster".
# Usage: scripts/kind-check.sh wiremock|mountebank <work folder>
set -euo pipefail
tool=$1
home=$(cd "$(dirname "$0")/.." && pwd)
work=$2/$tool
rm -rf "$work"
cp -r "$home/examples/orders-workspace" "$work"
export TESTFERRY_WORKSPACE=$work
tests=$work/orders-component-test
ferry() { node "$home/bin/testferry.js" "$@"; }

# "master" has the old tests only. On the branch "reference" somebody added the setup, a base class and dependencies.
cd "$tests"
commit() { git add -Af && git -c user.name=ci -c user.email=ci@example.com commit -q -m "$1"; }
git init -q -b master
mkdir ../finished && cp -r . ../finished && rm -rf ../finished/.git
base=src/test/java/com/example/orders/ComponentTest.java
rm -rf helm Dockerfile Jenkinsfile run-tests.sh "$base" src/test/java/com/example/orders/OrderCreateTest.java
node -e '
  const fs = require("fs");
  const text = fs.readFileSync("pom.xml", "utf8");
  fs.writeFileSync("pom.xml", text.replace(/ *<dependency>\s*<groupId>(com\.oracle|org\.apache\.commons)[\s\S]*?<\/dependency>\n/g, ""));
'
if grep -q ojdbc pom.xml; then exit 1; fi
commit old
git checkout -q -b reference
cp -r ../finished/. .
commit reference
git checkout -q master
git checkout -q -b setup
node -e '
  const fs = require("fs");
  const f = process.argv[1];
  const c = JSON.parse(fs.readFileSync(f, "utf8"));
  delete c.cluster;
  fs.writeFileSync(f, JSON.stringify(c));
' "$work/testferry-projects/orders/config.json"

values=(
  cluster.namespace=default cluster.eksName= cluster.eksRegion= cluster.pullSecret= cluster.serviceAccount=
  service.port=8080 service.health=/
  database.image=gvenzl/oracle-free:23-slim-faststart database.service=FREEPDB1 database.user=app database.password=app
  database.initFolder=/container-entrypoint-initdb.d
  redis.image=redis:7-alpine kafka.image=apache/kafka:3.9.0
  tests.repository=localhost:5000/orders-component-test tests.baseImage=maven:3.9-eclipse-temurin-17
  "tests.command=mvn -B test '-Dtest=*Test,!**/legacy/**'" tests.env.SHARED_URL=
  jenkins.agent=any stubs.files=stubs
)
if [ "$tool" = mountebank ]; then
  # Two files for one port, and a stub without an imposter around it.
  rm -rf stubs && mkdir -p stubs/more
  echo '{"port":4545,"protocol":"http","stubs":[{"predicates":[{"equals":{"path":"/one"}}],"responses":[{"is":{"body":"first"}}]}]}' >stubs/one.json
  echo '{"predicates":[{"equals":{"path":"/two"}}],"responses":[{"is":{"body":"second"}}]}' >stubs/more/two.json
  values+=(parts.stubs=mountebank parts.rabbitmq=yes stubs.image=bbyars/mountebank:2.9.1 stubs.ports=4545 rabbitmq.image=rabbitmq:3-alpine)
else
  values+=(stubs.image=wiremock/wiremock:3.9.2 stubs.ports=8080)
fi
ferry stack --like reference
ferry stack code
ferry stack code --write
grep -q ojdbc pom.xml && [ -f "$base" ]
# The converted test itself is not a part of the setup. testferry generates it from the case.
cp ../finished/src/test/java/com/example/orders/OrderCreateTest.java src/test/java/com/example/orders/
ferry stack set "${values[@]}"
ferry stack write
ferry cluster
helm lint --strict helm/orders --set service.image=a --set tests.image=b

# A stand-in for the service: it answers, but it is not the orders service. So the tests must fail, not be blocked.
printf 'FROM python:3-alpine\nCMD ["python", "-m", "http.server", "8080"]\n' | docker build -q -t stand-in:1 -
export BUILD_TAG="jenkins-$tool-1" SERVICE_IMAGE=stand-in:1
sh ci/build-image.sh
image=$(docker images localhost:5000/orders-component-test --format '{{.Repository}}:{{.Tag}}' | head -n 1)
kind load docker-image stand-in:1 "$image"

trap 'sh ci/uninstall.sh' EXIT
sh ci/install.sh
code=0
sh ci/test.sh || code=$?
[ "$code" = 1 ] || { echo "The tests must fail against the stand-in, but the code is $code"; exit 1; }
cat component-test-report/database.log | tail -n 5
grep -q 'init schema loaded, 0 errors' component-test-report/database.log
(ferry results component-test-report --build 1 || true) | tee result.txt
grep -Eq 'OrderCreate: .*11 failed' result.txt

release=$(helm list -q)
if [ "$tool" = mountebank ]; then
  [ "$(kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:4545/one")" = first ]
  [ "$(kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:4545/two")" = second ]
else
  kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:8080/__admin/mappings" | grep -q '/price-api/prices'
fi
trap - EXIT
sh ci/uninstall.sh
[ -z "$(helm list -q)" ]
echo "CLUSTER CHECK PASSED: $tool"
