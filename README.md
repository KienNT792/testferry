# testferry

[![CI](https://github.com/KienNT792/testferry/actions/workflows/ci.yml/badge.svg)](https://github.com/KienNT792/testferry/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

testferry converts and writes component tests for Java services. A script reads the code, the database
schema and the old tests, and writes the test files. An AI agent or a person only fills in the values that
need judgment.

[Tiếng Việt](README.vi.md)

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
- A Java service with Spring annotations and a component test repository with the Oracle schema as SQL file. A
  database repository is useful, but optional.

## Quick start

Try the example first. It needs nothing but Node.js:

```sh
git clone https://github.com/KienNT792/testferry.git
cd testferry/examples/orders-workspace
node ../../bin/testferry.js plan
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

For your own services, put the testferry folder next to your repositories:

```text
workspace/
  testferry/                this repository
  services/                 Java services, in any folder structure
  component-tests/          their component test repositories
  database/                 SQL files, optional
  testferry-projects/       your data, made by testferry
```

```sh
node testferry/bin/testferry.js init          # writes the skill for the Kiro agent
node testferry/bin/testferry.js pair          # suggests which service and tests belong together
node testferry/bin/testferry.js pair add      # asks for the folders of a pair and saves it
node testferry/bin/testferry.js next          # says what to do next, again and again
```

Continue with [Getting started](docs/getting-started.md).

## How it works

```mermaid
flowchart LR
  S[Service code] --> P[prep]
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
  R --> X[report: traceability]
```

- **You confirm each pair.** testferry shows how many endpoints of the service the tests really call. It works with a
  pair only after a person confirmed it. See [Pairs](docs/pairs.md).
- **No endpoint is missing in silence.** `explore` lists the whole API, compares it with OpenAPI, and names every place
  in the code that it cannot read.
- **Templates are yours.** testferry does not force a test framework on you. The three templates produce the
  files that your team already writes by hand. See [Templates](docs/templates.md).
- **No assertion gets lost.** Every assertion of an old test must appear in the new case, or a person approves
  that it is dropped.
- **No invented expectations.** Each expected value names its source: the old test, the specification, or the
  running service. The last one needs approval.
- **Test design with known techniques.** Equivalence partitions, boundary values and branches come from the code.
  See [Test design](docs/test-design.md).
- **Shared databases stay untouched.** Queries are masked and limited, and an optional hook blocks writing calls of
  the agent. See [Database access](docs/database.md).

## Documentation

| Document                                   | Content                                                 |
| ------------------------------------------ | ------------------------------------------------------- |
| [Getting started](docs/getting-started.md) | from an empty workspace to the first finished test      |
| [Pairs](docs/pairs.md)                     | which service and which test repository belong together |
| [The whole API](docs/explore.md)           | list all endpoints and close the holes in the list      |
| [Commands](docs/commands.md)               | every command, option and exit code                     |
| [Case file](docs/case-file.md)             | the JSON that you or the agent fills                    |
| [Templates](docs/templates.md)             | syntax and values                                       |
| [Test design](docs/test-design.md)         | how test conditions are derived and covered             |
| [Database access](docs/database.md)        | masked queries, approval, hook for MCP servers          |
| [Architecture](docs/architecture.md)       | modules, data flow and design decisions                 |
| [Testing](docs/testing.md)                 | how testferry itself is tested                          |

## Limits

- testferry reads Java as text. It understands common Spring, Feign, JPA, MyBatis, Kafka, RabbitMQ and Redis
  code. It does not see calls through reflection, generated code or a library outside the service repository.
- The database must be Oracle. Other dialects are not tested.
- It covers HTTP endpoints. Message listeners are listed, but testferry writes no tests for them.
- The code shows what a service does, not what it should do. New endpoints still need a specification.
- The integration with Kiro and with MCP servers is tested with simulated calls, not inside Kiro.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
