# Set up a project

[Tiếng Việt](setup-guide.vi.md)

This guide takes one service from nothing to its first finished test. You need it once per service. For the second
service most steps are short, because it can take over the templates of the first one.

| Step                                                 | Who                | Result                                        |
| ---------------------------------------------------- | ------------------ | --------------------------------------------- |
| [1. Install](#1-install)                             | you                | the tool lies in the workspace                |
| [2. Pair the repositories](#2-pair-the-repositories) | you                | `pairs.json` with a confirmed pair            |
| [3. List the API](#3-list-the-api)                   | agent, you decide  | `apis.md` without open places                 |
| [4. Fill config.json](#4-fill-configjson)            | agent or you       | paths and commands of your test repository    |
| [5. Write the templates](#5-write-the-templates)     | agent or you       | three files that look like your own tests     |
| [6. Prove the templates](#6-prove-the-templates)     | agent, you approve | the output equals a test that your team wrote |
| [7. Protect the database](#7-protect-the-database)   | you, optional      | the agent cannot write to a shared database   |
| [8. Finish the first test](#8-finish-the-first-test) | agent              | a case that passes twice                      |

At any time, `next` says which step comes now and who does it.

## Before you start

- [ ] Node.js 18 or newer: `node --version`
- [ ] The service repository and its component test repository are on your machine
- [ ] The test repository has a file with the init schema (`CREATE TABLE ...`)
- [ ] If the team has converted tests already: one that it considers good, as the model for the templates
- [ ] Useful, but optional: the database repository, and the local stack that runs the tests

All commands run in the workspace folder, on Linux, macOS, and in `cmd` or PowerShell on Windows.

## 1. Install

Put the tool into your workspace. Its place does not matter, for example `testferry` or `script/testferry`.

```sh
git clone https://github.com/KienNT792/testferry.git
```

Without Git access, choose **Code > Download ZIP** on GitHub, unpack it and rename the folder to `testferry`.

```text
workspace/
  .kiro/
  testferry/
  services/shop/orders-service/
  component-tests/shop/orders-ct/
  database/orders-db/
```

```sh
node testferry/bin/testferry.js init
```

```text
write   /work/workspace/.kiro/skills/testferry/SKILL.md
Workspace: /work/workspace
```

**Check the line `Workspace`.** If it is the wrong folder, set the variable `TESTFERRY_WORKSPACE` to the right one and
run `init` again. `init` also teaches the Kiro agent how to use testferry.

Shorter commands for one terminal session:

| Terminal   | Command                                                 | Then use  |
| ---------- | ------------------------------------------------------- | --------- |
| `cmd`      | `doskey tf=node testferry\bin\testferry.js $*`          | `tf next` |
| PowerShell | `function tf { node testferry\bin\testferry.js @args }` | `tf next` |
| bash       | `alias tf='node testferry/bin/testferry.js'`            | `tf next` |

## 2. Pair the repositories

```sh
node testferry/bin/testferry.js pair
node testferry/bin/testferry.js pair add
```

`pair` suggests which service and which test repository belong together. `pair add` asks for the folders and a name, and
then shows the evidence:

```text
orders
  service          services/shop/orders-service
  component tests  component-tests/shop/orders-ct
  database         database/orders-db
  evidence         the tests call 2 of 3 endpoints of the service
                   for example /api/v1/orders, /api/v1/orders/{orderId}
Do these folders belong together? [y/N]
```

Answer `y` only when the folders are right. A low number is fine when there are few old tests. With 0, look twice.

Confirming creates the folder `testferry-projects/orders`. See [Pairs](pairs.md) for changes and for many repositories.

## 3. List the API

```sh
node testferry/bin/testferry.js explore
```

```text
3 endpoints: 0 with a case, 2 with only an old test, 1 without a test, 0 left out
List: testferry-projects/orders/apis.md
```

Lines with `OPEN` name places that may hide an endpoint. Each of them needs an answer before new tests start. If the
service can run, compare the list with its OpenAPI page. See [The whole API](explore.md).

## 4. Fill config.json

`testferry-projects/orders/config.json` has `"?"` where testferry could not know the value.

| Key                | What to enter                                                        | Where to find it                             |
| ------------------ | -------------------------------------------------------------------- | -------------------------------------------- |
| `tests`            | folder with the old tests                                            | usually found by itself                      |
| `initSchema`       | the SQL file that creates the local database                         | the volume of the database in `compose.yaml` |
| `outputs[].path`   | where the three kinds of files belong, with `{{suite}}` as name      | the folders of your model test               |
| `testClass`        | name of the test class, for example `{{suite}}Test`                  | the model test                               |
| `commands.compile` | compiles the tests, for example `mvn -q test-compile`                | your pipeline                                |
| `commands.test`    | runs one class, for example `mvn -q test -Dtest={{testClass}}`       | your pipeline                                |
| `cleanedTables`    | tables that a truncate procedure empties before each run, or `["*"]` | the base class of your tests                 |
| `firstId`          | first case id, if ids must not collide with existing ones            | your data files                              |

Paths start at the component test repository. A finished example:

```json
{
  "tests": "src/test/java",
  "initSchema": "docker/init.sql",
  "testClass": "{{suite}}Test",
  "outputs": [
    {
      "per": "endpoint",
      "template": "templates/data.csv.tpl",
      "path": "src/test/resources/data/{{suite}}.csv"
    },
    {
      "per": "stub",
      "template": "templates/stub.json.tpl",
      "path": "stubs/{{suite}}-{{caseId}}-{{stubIndex}}.json"
    },
    {
      "per": "endpoint",
      "template": "templates/test.java.tpl",
      "path": "src/test/java/com/example/orders/{{testClass}}.java"
    }
  ],
  "commands": {
    "compile": "mvn -q test-compile",
    "test": "mvn -q test -Dtest={{testClass}}"
  }
}
```

If the tests run in Kubernetes, `cluster` names the Helm chart, for example `"cluster": { "chart": "helm/orders" }`. New projects
get it when testferry finds a chart. Set `"test": ""` if they cannot run on your machine at all. Results then come only from
a build. See [Tests in Kubernetes](cluster.md). No chart in the repository yet? See [Setup for Kubernetes](stack.md).

## 5. Write the templates

**Only old tests in the repository?** Then let testferry write everything that new tests need. It adds missing libraries to
your `pom.xml` and replaces nothing:

```sh
node testferry/bin/testferry.js kit
node testferry/bin/testferry.js kit --write
```

Compile, look at `git diff`, approve the templates as in step 6, and skip the rest of steps 5 and 6. Details: [Kit](kit.md).

**The team has converted tests already?** Then write templates that look like them.

A template is a copy of your model test in which the changing parts are replaced. Take the files of the model test one
after the other.

**Data file.** Your team wrote:

```csv
case_id,sql_1,sql_2
cleanup,DELETE FROM CUSTOMER_ORDER,DELETE FROM ACCOUNT WHERE ID = 1
1001,"INSERT INTO ACCOUNT (ID, TIER) VALUES (1, 'GOLD')",
```

`templates/data.csv.tpl` becomes:

```text
case_id,sql_1,sql_2
{{#cleanupPairs}}
cleanup,{{csv 0}},{{csv 1}}
{{/cleanupPairs}}
{{#cases}}
{{#dmlPairs}}
{{csv caseId}},{{csv 0}},{{csv 1}}
{{/dmlPairs}}
{{/cases}}
```

**Test class.** Your team wrote:

```java
@Test
void createOrder() {
    Response response = given().body("{\"accountId\":1}").request("POST", "/api/v1/orders");
    verify(response, 201, "{\"status\":\"PENDING\"}");
}
```

The method in `templates/test.java.tpl` becomes:

```text
{{#cases}}
@Test
void {{caseName}}() {
    Response response = given().body("{{java request.body}}").request("{{method}}", "{{java request.path}}");
    verify(response, {{expected.code}}, "{{java expected.body}}");
}
{{/cases}}
```

Rules that save time:

- Copy imports, base class, authentication and cache clearing as plain text. Only what differs between tests is a value.
- Use `{{java ...}}` inside Java strings, `{{csv ...}}` in CSV and `{{json ...}}` in JSON. They add the quotes and escapes.
- Remove the line with `TESTFERRY-SAMPLE`. `doctor` reports it as long as it is there.
- If your tests have no stub files, remove this entry from `outputs`. If they have more files, add entries.

All values and the syntax are in [Templates](templates.md). Then check:

```sh
node testferry/bin/testferry.js doctor
```

Repeat until there is no `ERROR`.

## 6. Prove the templates

Let testferry write the model test and compare it with the original:

```sh
node testferry/bin/testferry.js prep "POST /api/v1/orders" --name OrderCreate
```

1. Choose `--name` so that the paths in `outputs` lead to the files of the model test.
2. Fill `cases/OrderCreate.json` with exactly the data of the model test: ids, names, rows, stubs, expected values.
3. Compare. This writes nothing:

```sh
node testferry/bin/testferry.js gen OrderCreate --compare
```

```text
SAME    src/test/resources/data/OrderCreate.csv
SAME    stubs/OrderCreate-100001-1.json
DIFFERS src/test/java/com/example/orders/OrderCreateTest.java: 1 lines only in the file, 1 only in testferry
  file      - .header("X-User", "qa")
  testferry + .header("X-User", "tester")
```

| Result    | Meaning and next step                                                         |
| --------- | ----------------------------------------------------------------------------- |
| `SAME`    | equal, apart from spaces                                                      |
| `ORDER`   | the same lines in another order. Fine when the order does not matter          |
| `DIFFERS` | fix the template if the difference is in the form, fix the case if it is data |
| `MISSING` | the path in `outputs` or the `--name` leads to another file                   |

When only names, order and formatting differ, **you** approve it in `testferry-projects/orders/approvals.json`:

```json
{ "templates": true }
```

Change only this value and keep the others. Every later test depends on this step, so do not approve a difference that
you cannot explain.

The model test already exists, so `build OrderCreate` refuses to overwrite it when it still differs. Use `--force` if
testferry should manage this test from now on, or delete the case file if the model should stay as it is.

## 7. Protect the database

Only needed when the agent has an MCP server for a shared database:

```sh
node testferry/bin/testferry.js init --guard
```

This blocks writing calls of the agent. If the server has an unusual name, add `--mcp <name>`. Restart the Kiro session
afterwards. A database user with read-only rights is still the only reliable protection. See
[Database access](database.md).

## 8. Finish the first test

Ask the agent in Kiro:

> Use testferry to convert the tests of project orders. Start with one endpoint.

Or follow the steps yourself:

```sh
node testferry/bin/testferry.js next
```

| Output       | What you do                                                      |
| ------------ | ---------------------------------------------------------------- |
| `NEXT agent` | nothing. Without an agent: read `READ`, change `EDIT`, run `RUN` |
| `NEXT user`  | decide. The line `WHY` gives the reason                          |

The setup is complete when:

- [ ] `pair` shows `ok` for the project
- [ ] `explore` shows no `OPEN`
- [ ] `doctor` shows no `ERROR`
- [ ] `approvals.json` has `"templates": true`
- [ ] `run <case>` shows `PASS test run 1` and `PASS test run 2`, or `results` shows all cases of a build as passed

## The next service

```sh
node testferry/bin/testferry.js pair add payment --service services/shop/payment-service --tests component-tests/shop/payment-ct
node testferry/bin/testferry.js pair confirm payment --like orders
```

`--like` copies the templates and settings. Check the output paths and the package name in the templates, then continue
with step 3. Step 6 is needed again, because the other repository may differ.

## What to commit

| Path in `testferry-projects`                                             | Commit                                               |
| ------------------------------------------------------------------------ | ---------------------------------------------------- |
| `pairs.json`                                                             | yes, in a private repository of your team            |
| `<name>/config.json`, `approvals.json`, `templates/`, `cases/`, `locks/` | yes, in the same repository                          |
| `<name>/apis.md`, `known.json`, `report.md`, `results.json`              | yes, if you want to share the state                  |
| `<name>/work/`                                                           | no: packets, logs and queries. It is in `.gitignore` |

This folder describes your internal systems. Never put it into a public repository.

## Update testferry

Computers without access to GitHub: `update.cmd` brings a ZIP download into the repository of your company. See
[Update from a ZIP file](update.md).

Replace the `testferry` folder and run `init` again, with `--guard` if you use it. Your data lies outside this folder
and stays as it is. Read the [changelog](../CHANGELOG.md) before.

## Problems

| Message                                                       | Reason and solution                                                                                       |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `Folder not found: ... (searched in ...)`                     | the path is wrong, or the workspace is another folder. See step 1                                         |
| `... holds several repositories. Choose one`                  | you entered a group folder. Take one of the listed folders                                                |
| `No pair is confirmed yet` or `The pair ... is not confirmed` | run `pair confirm <name>`. A changed path needs a new confirmation                                        |
| `the service folder has no HTTP endpoint`                     | the two folders are swapped, or the module is one level deeper                                            |
| `"initSchema" does not exist`                                 | the path starts at the component test repository, not at the workspace                                    |
| `... is still the sample`                                     | remove the line with `TESTFERRY-SAMPLE` after you wrote the template                                      |
| `no value for {{...}}`                                        | typing mistake in a template. The values are in [Templates](templates.md)                                 |
| `These files exist and were not written by testferry`         | somebody wrote or changed the file by hand. Compare with `gen <case> --compare`, then decide on `--force` |
| `Run 1 passed and run 2 failed`                               | the test leaves data behind. Add the table to `cleanup` of the case                                       |
| `not valid JSON ... Write paths with "/"`                     | a Windows path with `\` in a JSON file                                                                    |
| `Unknown option`                                              | typing mistake, or an option of another command. See [Commands](commands.md)                              |
