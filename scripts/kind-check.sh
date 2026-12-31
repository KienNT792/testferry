#!/bin/bash
# System integration test of "stack write": writes the setup for the example, installs it in a real Kubernetes
# cluster (kind), runs the tests there and removes the release. Used by the CI job "cluster".
# Usage: scripts/kind-check.sh wiremock|mountebank <work folder> [oracle|postgres]
set -euo pipefail
tool=$1
database=${3:-oracle}
home=$(cd "$(dirname "$0")/.." && pwd)
work=$2/$tool
rm -rf "$work"
cp -r "$home/examples/orders-workspace" "$work"
[ "$database" = oracle ] || node -e 'require(process.argv[1]).toPostgres(process.argv[2])' "$home/scripts/postgres/example.js" "$work"
export TESTFERRY_WORKSPACE=$work
tests=$work/orders-component-test
ferry() { node "$home/bin/testferry.js" "$@"; }

# A repository with old tests only: no base class, no template, no Serenity, no JDBC driver, no chart.
cd "$tests"
cp -r . ../finished
cp -r ../testferry-projects ../finished-projects
rm -rf ../testferry-projects helm Dockerfile Jenkinsfile run-tests.sh stubs src/test/resources/data
rm src/test/java/com/example/orders/{ComponentTest,OrderCreateTest}.java
node -e '
  const fs = require("fs");
  const text = fs.readFileSync("pom.xml", "utf8");
  fs.writeFileSync("pom.xml", text.replace(/ *<dependency>\s*<groupId>(com\.oracle|org\.apache\.commons|com\.fasterxml)[\s\S]*?<\/dependency>\n/g, ""));
'
git init -q -b master
git add -Af
git -c user.name=ci -c user.email=ci@example.com commit -q -m old
git checkout -q -b setup
# Another branch has a finished setup. It only shows which parts are needed.
git checkout -q -b reference
cp -r ../finished/. .
git add -Af
git -c user.name=ci -c user.email=ci@example.com commit -q -m reference
git checkout -q setup

edit() { node -e 'const fs = require("fs"); const [f, code] = process.argv.slice(1); const c = JSON.parse(fs.readFileSync(f, "utf8")); new Function("c", code)(c); fs.writeFileSync(f, JSON.stringify(c, null, 2));' "$@"; }
project=$work/testferry-projects/orders
ferry init >/dev/null
ferry pair add orders --service orders-service --tests orders-component-test --db orders-db
ferry pair confirm orders --yes
# Nothing is downloaded on this machine, so a person has to name the versions.
edit "$project/config.json" "c.kit = { stubs: '$tool', package: 'com.example.orders.component', versions: { 'net.serenity-bdd:serenity-core': '4.2.9', 'net.serenity-bdd:serenity-rest-assured': '4.2.9', 'net.serenity-bdd:serenity-junit5': '4.2.9', 'com.oracle.database.jdbc:ojdbc8': '23.6.0.24.10', 'org.postgresql:postgresql': '42.7.4' } }"
ferry kit
ferry kit --write
edit "$project/approvals.json" 'c.templates = true'
ferry prep 'POST /api/v1/orders' --name OrderCreate
cp ../finished-projects/orders/cases/OrderCreate.json "$project/cases/"
ferry build OrderCreate
git diff

values=(
  cluster.namespace=default cluster.eksName= cluster.eksRegion= cluster.pullSecret= cluster.serviceAccount=
  service.port=8080 service.health=/
  database.user=app database.password=app
  redis.image=redis:7-alpine kafka.image=apache/kafka:3.9.0
  tests.repository=localhost:5000/orders-component-test tests.baseImage=maven:3.9-eclipse-temurin-17
  "tests.command=mvn -B test '-Dtest=*Test,!**/legacy/**'" tests.env.SHARED_URL=
  jenkins.agent=any stubs.files=stubs
)
if [ "$database" = postgres ]; then
  values+=(database.image=postgres:16-alpine database.service=orders database.initFolder=/docker-entrypoint-initdb.d)
else
  values+=(database.image=gvenzl/oracle-free:23-slim-faststart database.service=FREEPDB1
    database.initFolder=/container-entrypoint-initdb.d)
fi
if [ "$tool" = mountebank ]; then
  # Next to the generated stubs: another file for the same port, with an imposter around it.
  mkdir -p stubs/more
  echo '{"port":4545,"protocol":"http","stubs":[{"predicates":[{"equals":{"path":"/one"}}],"responses":[{"is":{"body":"first"}}]}]}' >stubs/more/one.json
  echo '{"predicates":[{"equals":{"path":"/two"}},{"equals":{"body":{"a":1}}}],"responses":[{"is":{"body":"second"}}]}' >stubs/more/two.json
  values+=(parts.rabbitmq=yes stubs.image=bbyars/mountebank:2.9.1 stubs.ports=4545 rabbitmq.image=rabbitmq:3-alpine)
else
  values+=(stubs.image=wiremock/wiremock:3.9.2 stubs.ports=8080)
fi
ferry stack --like reference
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
[ -f component-test-report/serenity/index.html ]

release=$(helm list -q)
if [ "$tool" = mountebank ]; then
  [ "$(kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:4545/one")" = first ]
  [ "$(kubectl exec "deployment/$release-service" -- wget -qO- --post-data '{"a":1,"b":2}' "http://$release-stubs:4545/two")" = second ]
  kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:4545/price-api/prices/BIG" | grep -q price
  if kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:4545/unknown"; then echo 'A missing stub must be noticed'; exit 1; fi
else
  kubectl exec "deployment/$release-service" -- wget -qO- "http://$release-stubs:8080/__admin/mappings" | grep -q '/price-api/prices'
fi
trap - EXIT
sh ci/uninstall.sh
[ -z "$(helm list -q)" ]
echo "CLUSTER CHECK PASSED: $tool"
