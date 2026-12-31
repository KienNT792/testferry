# Testing

How testferry itself is tested. The terms follow the ISTQB Certified Tester Foundation Level syllabus, version 4.0.1.
How testferry designs tests for your services is described in [Test design](test-design.md).

## Test levels

| Level              | Folder                                             | Test object                                                                                                                                              | Runs              |
| ------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Component          | `test/component`                                   | single functions, without the example workspace                                                                                                          | locally and in CI |
| Integration        | `test/integration`                                 | modules together with real files of the example workspace                                                                                                | locally and in CI |
| System             | `test/system`                                      | the whole program as a user starts it, from an empty project to the report                                                                               | locally and in CI |
| System integration | CI jobs `oracle`, `postgres`, `java` and `cluster` | the generated SQL and a copied schema in real databases, the generated Java class with the Java compiler, the written setup in a real Kubernetes cluster | in CI only        |

The integration tests start the program as a process too. They check the cooperation of a few modules, the system tests
check complete workflows.

```sh
npm ci
npm test                    # all levels
npm run test:component      # one level
npm run coverage            # with coverage and thresholds
npm run trace               # requirements and their tests
npm run verify              # everything that has to pass before a commit
```

## Techniques

| Technique                | Used for                                                                   |
| ------------------------ | -------------------------------------------------------------------------- |
| Equivalence partitioning | column types, assertion styles, forms of SQL, kinds of command line input  |
| Boundary value analysis  | length of columns, `@Min`, `@Max`, `@Size`                                 |
| Decision table           | `[REQ-09]` one row per mistake in a case file and its message              |
| State transition         | `[REQ-13]` from open to filled, checked, passed, failed and changed        |
| Statement and branch     | coverage thresholds in `.c8rc.json`                                        |
| Error guessing           | Windows line ends, spaces in paths, comments in SQL, unreadable hook input |

## Requirements

Each test names the requirements it checks. `npm run trace` fails when a requirement has no test or when a test names
an unknown requirement.

| Id     | Requirement                                                                                           | Risk   |
| ------ | ----------------------------------------------------------------------------------------------------- | ------ |
| REQ-01 | Finds the workspace and its repositories and registers projects                                       | low    |
| REQ-02 | Finds endpoints with their tables, routines, downstream calls, caches and messages                    | high   |
| REQ-03 | Compares the init schema with the database repository and copies missing objects                      | medium |
| REQ-04 | Writes a packet and a case file, and never overwrites a case file                                     | medium |
| REQ-05 | Derives test conditions and reports those that are not covered                                        | medium |
| REQ-06 | Loses no assertion of an old test                                                                     | high   |
| REQ-07 | Writes valid INSERT and DELETE statements in the right order                                          | high   |
| REQ-08 | Renders templates, escapes values and reports mistakes in a template                                  | medium |
| REQ-09 | Finds mistakes in a case file before the test runs                                                    | high   |
| REQ-10 | Writes the same files for the same input and protects edits made by hand                              | medium |
| REQ-11 | Runs a checked test twice and finds data that is left over                                            | medium |
| REQ-12 | Stops until a person approves templates, fakes, lost assertions and observed values                   | high   |
| REQ-13 | Names the next step and who does it                                                                   | medium |
| REQ-14 | Finds new, changed, unfinished and removed endpoints                                                  | medium |
| REQ-15 | Prints only reading, masked and limited queries, and only for approved tables                         | high   |
| REQ-16 | Blocks writing and unreadable calls to a database MCP server                                          | high   |
| REQ-17 | Prints no secrets and stores none in logs                                                             | high   |
| REQ-18 | Rejects wrong use with a clear message and exit code 2                                                | low    |
| REQ-19 | Reports traceability, coverage, results and residual risks                                            | medium |
| REQ-20 | Runs on Windows and Linux without other packages                                                      | high   |
| REQ-21 | Pairs service and test repositories, and uses no pair before a person confirmed it                    | high   |
| REQ-22 | Lists the whole HTTP API and names every place that may hide an endpoint                              | high   |
| REQ-23 | Reads the result of a build for each case, and tells failed tests from an unready environment         | high   |
| REQ-24 | Finds mistakes in charts and scripts that break or falsify tests only in the cluster                  | medium |
| REQ-25 | Expects messages only when something checks them                                                      | medium |
| REQ-26 | Plans and writes a missing Kubernetes setup without copying values or replacing foreign files         | high   |
| REQ-27 | Puts a download into the repository of a company, loses no change there, and reloads the skill        | high   |
| REQ-28 | Takes needed tables and routines with their dependencies from a shared database, reads structure only | high   |
| REQ-29 | Finds the endpoint and all checks of old tests that use helper classes and libraries                  | high   |
| REQ-30 | Writes what new tests need into the existing repository, and replaces no file or template of the team | high   |
| REQ-31 | Works with PostgreSQL as with Oracle: schema, test data, queries, base class and Kubernetes setup     | high   |

The CI jobs `oracle` and `postgres` copy an invented schema through an MCP server, load the files into an empty schema, copy that one
too, and compare both results. `test/support/postgres-sit.json` holds the answers of that PostgreSQL, so that the other
tests need no database. `scripts/postgres/record.js` writes it.

## Entry and exit criteria

A change may be tested when it is formatted, has no lint error and has a test for each new behaviour.

A change may be merged when:

- all tests pass on Windows and Linux with Node.js 18, 20, 22 and 24
- coverage is at least 90 % for statements, lines and functions, and 80 % for branches
- every requirement has a test
- the generated SQL runs twice in Oracle and in PostgreSQL, and the generated Java class compiles
- the setup written by `stack` starts in Kubernetes, runs the tests and is removed again

## Defects

Each fixed defect gets a test that fails without the fix. The test names the requirement that the defect broke.

## What is not tested

- The hook and the skill inside Kiro. The tests call the hook with input as Kiro documents it.
- A run of the generated test against a running service. The example has no service that can start.
- The generated Jenkinsfile in Jenkins, and the scripts against Amazon EKS. CI runs the same scripts in a local cluster.
- Java and SQL styles outside the tests and a few public projects. If testferry misses something, please open an issue
  with a small, invented example.
