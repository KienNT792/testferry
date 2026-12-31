# Architecture

testferry is a command line program for Node.js without dependencies. It keeps no server and no database. All state
lies in JSON files that people can read and review.

## Data flow

1. **Read.** Java, SQL and XML files become a small model: types, methods, tables, routines.
2. **Trace.** From an endpoint, `trace` follows the calls and collects tables, routines, downstream calls, caches and
   messages.
3. **Prepare.** `prep` writes a packet for the reader and a case file with open values.
4. **Generate.** `build` turns the case file into SQL statements and fills the templates.
5. **Check.** `check` compares the case with the schema, the old assertions, the stubs and the test conditions.
6. **Run.** `run` calls your build tool twice and stores the masked log.

## Modules

| Module                                                                                                                                    | Task                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `cli.js`, `paths.js`                                                                                                                      | command line, exit codes, location of workspace and data                                                              |
| `repos.js`, `pairs.js`, `pair.js`                                                                                                         | find repositories, store pairs with their evidence, commands for pairs                                                |
| `sql.js`, `java.js`                                                                                                                       | read SQL and Java text                                                                                                |
| `api.js`, `explore.js`                                                                                                                    | the whole API, open places, comparison with OpenAPI                                                                   |
| `trace.js`, `shape.js`                                                                                                                    | calls of an endpoint, JSON shapes, exceptions, unfinished code                                                        |
| `library.js`, `classfile.js`, `reach.js`                                                                                                  | find helper classes in libraries, read compiled classes, follow a test to its request                                 |
| `old-tests.js`                                                                                                                            | find old tests and their assertions                                                                                   |
| `design.js`                                                                                                                               | test conditions                                                                                                       |
| `project.js`                                                                                                                              | configuration, case files, approvals, state                                                                           |
| `packet.js`, `prep.js`                                                                                                                    | work packet and case skeleton                                                                                         |
| `kit.js`, `maven.js`, `pom.js`, `kit/`                                                                                                    | the files that new tests need, the libraries of a Maven project, and edits in `pom.xml`                               |
| `seed.js`, `template.js`                                                                                                                  | SQL statements, values for templates, rendering                                                                       |
| `build.js`, `check.js`, `schema.js`                                                                                                       | generate, check, run, init schema                                                                                     |
| `cluster.js`, `results.js`                                                                                                                | static checks of chart and pipeline, results of a build                                                               |
| `stack.js`, `reference.js`, `datasources.js`, `stack-files/`                                                                              | plan and write a missing Kubernetes setup, read a reference branch                                                    |
| `update.js`, `unzip.js`                                                                                                                   | bring a download into another repository                                                                              |
| `next.js`, `changes.js`, `report.js`                                                                                                      | navigation, change detection, report                                                                                  |
| `dbquery.js`, `guard.js`                                                                                                                  | masked queries, hook                                                                                                  |
| `dialect.js`, `datasources.js`                                                                                                            | what differs between Oracle and PostgreSQL, and which one a service uses                                              |
| `mcp.js`, `pull.js`, `schema-files.js`, for Oracle `catalog.js`, `ddl.js`, `pull-oracle.js`, for PostgreSQL `pg-catalog.js`, `pg-pull.js` | call the MCP server of the workspace, read the dictionary of the database, follow dependencies, write the init schema |
| `workspace.js`, `setup.js`, `guides/*.md`                                                                                                 | `init`, `scan`, `doctor`, `plan`, texts for the agent                                                                 |

## Decisions

| Decision                                      | Reason                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| No dependency at run time                     | it must work on locked down machines without a package registry                                     |
| Read Java as text instead of a full parser    | no build and no class path needed. The price: unusual code can be missed, so packets name the files |
| Templates belong to the user                  | each team has its own base class, data format and stub server                                       |
| A case file instead of generated code to edit | small to review, and the same check runs for people and agents                                      |
| `next` prints one step                        | an agent needs few instructions and cannot skip an approval                                         |
| A person confirms each pair of repositories   | everything else depends on it, and similar names are easy to mix up                                 |
| Approvals in a separate file                  | the diff shows who accepted a risk                                                                  |
| No deployment by testferry                    | the pipeline already does it, and a developer tool should not need rights in a cluster              |
| `stack` copies nothing from the reference     | a branch that is not merged may still change, and its values belong to another service              |
| `schema pull` calls the MCP server itself     | source code would cost tokens on its way through a model and could come out changed                 |
| Unclear means blocked                         | an unknown option, an open value or an unreadable database call is an error, never a guess          |
| Data outside the tool folder                  | an update cannot overwrite it, and it cannot get into this repository                               |
