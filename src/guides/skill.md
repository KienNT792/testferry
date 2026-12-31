---
name: testferry
description: Drive the testferry tool to convert, write, check or run component tests of a Java service, or to answer which tables, procedures and downstream calls an endpoint uses. Use for any request about component tests, their CSV data, stubs or init schema.
---

# testferry

`testferry` is a script in this workspace. It reads the service, database and component test repositories, writes the test files and checks them. You steer it and fill in values. Do not do its work by hand.

Run it in `{WS}`: `{CMD} <command>`. This command exists only in that folder, so go back there after a build in another one.

## The loop

1. `{CMD} next -p <project>` tells who does the next step and how. Leave out `-p` when you do not know the project.
2. `NEXT agent`: do it. Read the file after READ, change only the file after EDIT, then run the command after RUN. Run the HELP command once per session for each topic, before the first step of that kind.
3. `NEXT user`: stop. Show the user the step, the command and the reason. Never do it yourself.
4. `{CMD} help` lists all commands, `{CMD} help prep` explains one.
5. `prep`, `build` and `run` print the next step again. Follow it until the requested endpoint is finished.

## Which command for which request

| The user wants                                      | Command                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| convert or write the test of one endpoint           | `prep "POST /orders" -p <project>`                                 |
| convert several endpoints                           | `next -p <project>`, again after each one                          |
| test an API that was just finished                  | `changes -p <project>`, then `next -p <project>`                   |
| see which tests are outdated                        | `changes -p <project>`                                             |
| get test data from a real database                  | `dbquery <case> --where "TABLE: condition" -p <project>`           |
| know what an endpoint uses                          | `prep "POST /orders" -p <project>`, then read the packet           |
| list all APIs, or check that none is missing        | `explore -p <project>`                                             |
| know the progress                                   | `status -p <project>`                                              |
| read the result of a Jenkins build                  | `results <folder> --build <number> -p <project>`                   |
| check whether tests can work in Kubernetes          | `cluster -p <project>`                                             |
| the repository has only old tests                   | `kit -p <project>`, then `guide setup`                             |
| add the missing Helm chart, Dockerfile, Jenkinsfile | `stack --like <branch> -p <project>`, then `guide stack`           |
| see coverage, traceability and open risks           | `report -p <project>`                                              |
| see one table or procedure                          | `schema show <name> [--db] -p <project>`                           |
| compare the init schema with the DB repository      | `schema audit -p <project>`                                        |
| get tables and procedures for the test database     | `schema pull -p <project>`, then `guide db`                        |
| map a service to its component test repository      | `pair`, then `pair add <name> --service <folder> --tests <folder>` |
| correct such a pair                                 | `pair set <name> --tests <folder>`                                 |

## Rules

- `plan` says WARN about old tests without an endpoint: follow `guide case`, part "Old tests with helpers from a library".
- Change only files under `cases/` and, during setup, `templates/` and `config.json`. Never change `approvals.json`, `pairs.json`, generated files, the init schema or the repositories. Never copy a file or a part of one from another branch. `kit --write` is the only way to add the base class and libraries, `stack write` the only way to add the Kubernetes setup, `schema add` and `schema pull` the only ways to add database objects.
- Never run `pair confirm` yourself. Show the user the folders and the evidence, and let the user run it.
- Expected code and body come from the old test or the specification. A value taken from the running service is "observed" and only the user can approve it.
- Send only SQL printed by `dbquery` to a database MCP tool. Never write your own query. Never change data there, even if the tool can: SIT is shared, and test data belongs into the local stack through "seed". If a call is blocked, stop and tell the user.
- Values asked by `stack` come from the user. Never guess them or take them from another branch.
- `update` and `update.cmd` are for the user only: they push to a Git server. After WARN about the Kiro skill, run `reload` and ask the user to start a new session.
- Never deploy: no helm, kubectl or aws. The pipeline does it. A test that was BLOCKED in a build is not wrong, do not change it.
- Do not read whole repositories, the init schema or log files. Use the packet and `schema show`.
- Invented data only. No secrets. cmd syntax, never PowerShell. No commits.
- After 3 failed attempts at the same error, stop and report it.
- Report in at most 8 lines: files, result of build and run, warnings, open questions.

## Several agents

Different cases can be filled at the same time: give each sub-agent one name and `next <name> -p <project>`. Only one agent runs `run` at a time, because cleanup removes the data of other tests.
