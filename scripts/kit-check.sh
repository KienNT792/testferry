#!/bin/bash
# Compiles what "kit" writes, with real libraries, for each kind of test repository. For JUnit 5 it also runs the
# classes of the kit. Used by the CI job "java". Usage: scripts/kit-check.sh <work folder>
set -euo pipefail
home=$(cd "$(dirname "$0")/.." && pwd)
for variant in '5 true' '4 true' '5 false'; do
  read -r junit serenity <<<"$variant"
  echo "=== JUnit $junit, Serenity: $serenity"
  work=$1/kit-$junit-$serenity
  rm -rf "$work" && cp -r "$home/examples/orders-workspace" "$work"
  export TESTFERRY_WORKSPACE=$work
  cd "$work/orders-component-test"
  rm -rf stubs src/test/resources/data src/test/java/com/example/orders/{ComponentTest,OrderCreateTest}.java
  project=$work/testferry-projects/orders
  node -e '
    const fs = require("fs");
    const [project, junit, serenity] = process.argv.slice(1);
    const f = `${project}/config.json`;
    const c = JSON.parse(fs.readFileSync(f, "utf8"));
    const s = "4.2.9";
    c.commands = {};
    c.kit = { junit: Number(junit), serenity: serenity === "true", package: "com.example.orders.component", versions: {
      "net.serenity-bdd:serenity-core": s, "net.serenity-bdd:serenity-rest-assured": s, "net.serenity-bdd:serenity-junit5": s,
      "net.serenity-bdd:serenity-junit": s, "junit:junit": "4.13.2" } };
    fs.writeFileSync(f, JSON.stringify(c));
  ' "$project" "$junit" "$serenity"
  node "$home/bin/testferry.js" kit --templates --write
  node "$home/bin/testferry.js" build OrderCreate --force
  if [ "$variant" = '5 true' ]; then
    cp "$home/scripts/kit/KitTest.java" src/test/java/com/example/orders/component/
    printf 'case_id,sql_1,sql_2\r\n1,"INSERT INTO A VALUES (%sx, ""y""%s)",\n2,"a\nb",Phí' "'" "'" >src/test/resources/kit.csv
    mvn -B -q test -Dtest=KitTest
  else
    mvn -B -q test-compile
  fi
done
echo 'KIT CHECK PASSED'
