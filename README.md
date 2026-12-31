# testferry

[![CI](https://github.com/KienNT792/testferry/actions/workflows/ci.yml/badge.svg)](https://github.com/KienNT792/testferry/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

testferry converts and writes component tests for Java services. A script reads the code, the database
schema and the old tests, and writes the test files. An AI agent or a person only fills in the values that
need judgment.

[Tiếng Việt](README.vi.md) · [Setup guide](docs/setup-guide.md) · [Commands](docs/commands.md) · [Changelog](CHANGELOG.md)

## Why

Teams often write component tests by hand: call a shared environment, copy the answer into the test, repeat.
That is slow, it depends on other services, and it leaves rubbish data behind. An AI agent can do the same
work, but it reads thousands of lines for every endpoint and invents what it does not find.

testferry splits the work:

| The script does                                                               | The agent or person does            |
| ----------------------------------------------------------------------------- | ----------------------------------- |
| find tables, procedures, downstream calls, caches and messages of an endpoint | choose test data                    |
| take every assertion out of the old test                                      | say what the specification expects  |
| derive test conditions from validation rules and exceptions                   | decide which conditions to skip     |
| write `INSERT` and `DELETE` statements, stubs and test classes                |                                     |
| check the result and run the test twice                                       | approve anything that is not proven |

## Requirements

- Node.js 18 or newer. testferry has no other dependency and needs no network.
- A Java service with Spring annotations and a component test repository with the Oracle or PostgreSQL schema as SQL file. A
  database repository is useful, but optional.

## Try the example

It needs nothing but Node.js:

```sh
git clone https://github.com/KienNT792/testferry.git
cd testferry/examples/orders-workspace
node ../../bin/testferry.js explore
node ../../bin/testferry.js prep "GET /api/v1/orders/{id}"
```

`prep` writes a work packet of about 2,000 characters and a case file, then says what to do next:

```text
Packet: testferry-projects/orders/work/OrderGet.md (2.2k characters)
Case file created: testferry-projects/orders/cases/OrderGet.json
1 old tests, 2 assertions, 1 tables, 0 routines, 0 downstream calls, 4 test conditions.
NEXT agent: fill the 7 open "?" of OrderGet
READ testferry-projects/orders/work/OrderGet.md
EDIT testferry-projects/orders/cases/OrderGet.json
RUN  node ../../bin/testferry.js build OrderGet -p orders
```

## Set up your project

Put the testferry folder into the workspace that holds your repositories. Their folder structure does not matter:

```text
workspace/
  testferry/                this repository, or for example script/testferry
  services/                 Java services
  component-tests/          their component test repositories
  database/                 SQL files, optional
  testferry-projects/       your data, made by testferry
```

| Step                     | Command or file        | Result                                                        |
| ------------------------ | ---------------------- | ------------------------------------------------------------- |
| 1. Install               | `init`                 | the Kiro agent knows how to use testferry                     |
| 2. Pair the repositories | `pair`, `pair add`     | you confirm which service and which tests belong together     |
| 3. List the API          | `explore`              | all endpoints with their tests, and what is still unclear     |
| 4. Describe your tests   | `config.json`          | paths and commands of your test repository                    |
| 5. Get the templates     | `kit`, `doctor`        | base class, templates and libraries for the new tests         |
| 6. Prove the templates   | `gen <case> --compare` | the output equals a test that your team wrote. You approve it |

Start with `node testferry/bin/testferry.js init`. It writes the short command `tf` into the workspace, so after that it is
`tf pair`, `tf next` and so on (`./tf` in bash). The [setup guide](docs/setup-guide.md) explains each step with
examples and has a list of common problems. Steps 4 to 6 need real work only for the first service. The next one can take
over the result.

## Daily use

| You want to                           | Command                                   |
| ------------------------------------- | ----------------------------------------- |
| know what comes next, and who does it | `next`                                    |
| convert or write the test of one API  | `prep "POST /orders"`, then follow `next` |
| test an API that was just finished    | `changes`, then `next`                    |
| generate, check and run a case        | `build <case> --run`                      |
| see coverage, traceability and risks  | `report`                                  |
| read the result of a pipeline build   | `results <folder> --build <number>`       |

With Kiro you only ask, for example "Use testferry to write the test of the new endpoint in project orders". The agent
runs the commands. It stops at `NEXT user`, because those decisions are yours.

## How it works

```mermaid
flowchart LR
  S[Service code] --> X[explore: all endpoints]
  X --> P[prep: one endpoint]
  D[DB repository] --> P
  O[Old tests] --> P
  P --> W[Work packet]
  P --> C[Case file with open values]
  W --> A[Agent or person fills the values]
  C --> A
  A --> B[build: generate and check]
  T[Your templates] --> B
  B --> F[CSV data, stubs, test class]
  F --> R[run: compile, test twice]
  R --> Z[report: traceability]
```

- **You confirm each pair.** testferry shows how many endpoints of the service the tests really call. It works with a
  pair only after a person confirmed it. See [Pairs](docs/pairs.md).
- **Gaps in the API list are visible.** `explore` lists the whole API, compares it with OpenAPI, and names every place
  in the code that it cannot read.
- **Templates are yours.** For a repository with only old tests, [`kit`](docs/kit.md) writes a complete set. If your team
  has a style of its own, three templates produce the files that it already writes by hand. See [Templates](docs/templates.md).
- **No assertion gets lost.** Every assertion of an old test must appear in the new case, or a person approves
  that it is dropped.
- **No invented expectations.** Each expected value names its source: the old test, the specification, or the
  running service. The last one needs approval.
- **Test design with known techniques.** Equivalence partitions, boundary values and branches come from the code.
  See [Test design](docs/test-design.md).
- **Local and in Kubernetes.** The same test runs on a developer machine and in a Helm release of the pipeline. testferry
  checks the chart before, reads the JUnit or Serenity report after, and never deploys itself. See
  [Tests in Kubernetes](docs/cluster.md).
- **Shared databases stay untouched.** Queries are masked and limited, and an optional hook blocks writing calls of
  the agent. See [Database access](docs/database.md).

## Documentation

| Document                                                                  | Content                                                              |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Setup guide](docs/setup-guide.md) ([Tiếng Việt](docs/setup-guide.vi.md)) | from an empty workspace to the first finished test                   |
| [Pairs](docs/pairs.md)                                                    | which service and which test repository belong together              |
| [The whole API](docs/explore.md)                                          | list all endpoints and close the holes in the list                   |
| [Commands](docs/commands.md)                                              | every command, option and exit code                                  |
| [Case file](docs/case-file.md)                                            | the JSON that you or the agent fills                                 |
| [Tests in Kubernetes](docs/cluster.md)                                    | checks for the Helm chart, and results of a build                    |
| [Kit](docs/kit.md)                                                        | base class, templates, Serenity settings and libraries for new tests |
| [Setup for Kubernetes](docs/stack.md)                                     | plan and write a missing chart, Dockerfile and Jenkinsfile           |
| [Update](docs/update.md)                                                  | bring a ZIP download into the repository of your company             |
| [Templates](docs/templates.md)                                            | syntax and values                                                    |
| [Test design](docs/test-design.md)                                        | how test conditions are derived and covered                          |
| [PostgreSQL](docs/postgresql.md)                                          | what is different from Oracle, and services with two databases       |
| [Database access](docs/database.md)                                       | masked queries, approval, hook for MCP servers                       |
| [Architecture](docs/architecture.md)                                      | modules, data flow and design decisions                              |
| [Testing](docs/testing.md)                                                | how testferry itself is tested                                       |

## Limits

- testferry reads Java as text. It understands common Spring, Feign, JPA, MyBatis, Kafka, RabbitMQ and Redis
  code. It does not see calls through reflection, generated code or a library outside the service repository.
- `RouterFunction` and JAX-RS endpoints are found, but have to be entered by hand. An endpoint that leaves no trace in the
  source is found only by the comparison with an OpenAPI file.
- The database must be Oracle or [PostgreSQL](docs/postgresql.md), and one for each project. When a service also uses another
  one, for example SQL Server, testferry says so. It writes no container, schema or test data for it.
- It covers HTTP endpoints. Message listeners are listed, but testferry writes no tests for them.
- The code shows what a service does, not what it should do. New endpoints still need a specification.
- The integration with Kiro and with MCP servers is tested with simulated calls, not inside Kiro.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
