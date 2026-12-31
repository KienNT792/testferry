# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.14.0] - 2026-12-31

### Added

- `init` and `reload` write the short command `tf` into the workspace: `tf.cmd` for the Windows command prompt, `tf` for
  bash and Git Bash. All hints of testferry and the Kiro skill use it. A file `tf` of somebody else is never replaced.

## [0.13.0] - 2026-12-31

### Added

- Services with PostgreSQL: reading of schemas and Flyway migrations, test data, masked queries, `schema pull` from the
  catalog of PostgreSQL 11 or newer, base class and driver of `kit`, and the Kubernetes setup of `stack`.
- `dbKind` in `config.json` chooses the database of a service that uses both. `doctor` shows it.
- With several database MCP servers, the one whose name fits the database is taken.
- `build` refuses a value for a computed column.

### Fixed

- The hook against writing let statements of PostgreSQL pass that change data inside of `WITH`, call functions such as
  `setval`, or hide behind `$$` marks and nested comments.
- Column names that are reserved words or were created with quotes had no quotes in the test data.

## [0.12.1] - 2026-12-31

### Changed

- The ZIP file of GitHub no longer holds the folder `test/`. It is smaller and has no archives inside, which some company
  networks hold back. The tests stay in the repository.

## [0.12.0] - 2026-12-31

### Added

- `kit` writes what new tests need into a repository that has only old ones: base class, loader for the CSV files, JSON
  comparison, templates and Serenity settings. It adds missing libraries to the existing `pom.xml` and replaces nothing.
- Templates know `stub.urlPath`, `stub.query`, `stub.queryList`, `stub.requestBody` and `{{@first}}`.
- The pipeline script writes the Serenity report, also when a test failed.

### Changed

- `stack` without converted templates leads to `kit`, and no longer looks for classes and libraries in the reference.
- Mountebank answers 404 when no stub fits. Before, it answered 200 with an empty body.

### Removed

- `stack code` of 0.11.0, which took classes and parts of `pom.xml` from another branch. That version was withdrawn.

## [0.10.0] - 2026-12-31

### Added

- Old tests are followed through helper classes in the test repository and in libraries of the local Maven or Gradle
  repository. So a test finds its endpoint when the address lies in a jar.
- The packet shows the code of the library classes that an old test uses, from the sources or from the compiled class.
- `plan` writes `work/old-tests.md` with the endpoint of each old test, and warns about tests that belong to none.
- `libraries` and `oldTests` in `config.json` name jars and tests by hand.

### Fixed

- Checks in the Screenplay style (`should(seeThat(...))`, `seeThatResponse`, `Ensure`) and checks inside of helper classes
  were not listed as assertions of an old test and could get lost.

## [0.9.2] - 2026-12-31

### Fixed

- `stack` led the connection of a second database such as SQL Server to the Oracle container. Now it names this database
  and leaves its variables open. `schema pull` says that names it cannot find may belong there.

## [0.9.1] - 2026-12-31

### Added

- `schema pull` works with MCP servers that refuse `DBMS_XMLGEN`. It uses the DDL tool of the server for the parts that
  the dictionary shows only that way. `dbDdl` names this tool when testferry does not find it.

### Fixed

- One object with a name that the server refuses no longer stops `schema pull`.
- An `initSchema` that the current branch does not have is explained, and `next` leads to `schema pull`.

## [0.9.0] - 2026-12-31

### Added

- `schema pull` finds the tables and routines that the service needs in the shared database, with everything they depend
  on, and writes them as files. It uses the database MCP server of the workspace, reads structure only, and needs the
  approval `dbStructure` once.
- The init schema may be a folder with one file for each object. `init.sql` keeps the order.
- The database container compiles all objects after loading and names those that stay invalid. `grants.sql` runs as an
  administrator before.

### Fixed

- `stack` works in a repository that has no init schema yet.

## [0.8.0] - 2026-12-31

### Added

- `stack` plans and writes the Helm chart, Dockerfile, pipeline scripts and Jenkinsfile that a repository does not have
  yet. A branch or folder with a finished setup shows which parts are needed. No file and no value is copied from it.
- `update` and `update.cmd` bring a ZIP download into the Git repository of a company, commit, push and reload.
- `reload` brings the Kiro skill and the hook in a workspace to the installed version. `next` says when it is needed.

### Fixed

- `results` finds reports below a folder named `target` or `build`.
- The chart of the example creates the tables in the schema of the application user.

## [0.7.4] - 2026-12-31

### Added

- `"key": ["ID"]` in a seed row names the identifying columns of a table without a primary key, for `DELETE` and `keep`.

### Changed

- The check says that rows of a table without a primary key are added again in every run, and how to fix it.

## [0.7.3] - 2026-12-31

### Added

- `"keep": true` in a seed row inserts shared settings only when they are missing, and never deletes them.

### Changed

- "Maybe unfinished" in the packet names the reason and the line, for example a TODO comment.

## [0.7.2] - 2026-12-31

### Added

- `help`, `help <command>`, `-h` and `version` work, not only `--help` and `--version`.

### Changed

- An unknown command prints a short answer with the most likely command, not the complete help.

## [0.7.1] - 2026-12-31

### Fixed

- `expr.matchAll is not a function` when Java code passes `toString()`, `valueOf(...)` or a similar name without an object.
- Endless recursion when a class extends a class with the same name from another package.

### Changed

- A bug in testferry prints a short report with the place in the code and exits with 3.

## [0.7.0] - 2026-12-31

### Added

- `results` reads the report of a build, JUnit XML or Serenity, and updates each case. Errors of an unready environment
  are `BLOCKED` and not `FAILED`.
- `cluster` checks the Helm chart, the Dockerfile and the pipeline scripts for mistakes that break or falsify tests only in
  Kubernetes.
- `messages` in a case describes the Kafka or RabbitMQ messages that the service must send, for templates that check them.
- `report` names the build and the image, and shows cases that passed only on a developer machine.
- The example has a Helm chart, a Dockerfile and a sketch of a Jenkinsfile.

### Changed

- With `cluster` in `config.json`, a case is finished only when it passed in a build.
- A setup guide in English and Vietnamese replaces "Getting started". The README shows the setup and the daily commands.

## [0.6.0] - 2026-12-30

### Added

- `explore` lists the whole API with its tests in `apis.md`, and names every place that may hide an endpoint.
- `explore --openapi <file>` compares the code with an OpenAPI file. OpenAPI files inside the service are read as well.
- `extraEndpoints` in `config.json` adds endpoints by hand. `ignored` in `approvals.json` leaves one out with a reason.
- `next` closes the holes in the list before it starts new tests. `report` shows what is left out.
- The work packet shows the context path of the service.

### Fixed

- Mappings with several paths became one wrong path. Mappings with several methods kept only the first one.
- Paths with settings such as `${api.path}`, inherited endpoints, own controller annotations and interfaces of interfaces
  were wrong or missing.
- Class annotations with braces, for example `produces = {...}`, were cut off, so the endpoints were missing.
- A path with an unknown constant was shown without this part. It is now an open place.

## [0.5.0] - 2026-12-30

### Added

- `pair` maps each service to its component test repository. It suggests pairs by the endpoints that the tests call,
  asks for the folders, and saves everything in `testferry-projects/pairs.json`.
- testferry works with a pair only after a person confirmed it. A changed folder needs a new confirmation.
- `pair confirm --like <project>` takes over templates and settings of another project.
- Services and tests can lie in separate folders with many repositories each.
- The tool can lie deeper in the workspace, for example in `script/testferry`.

### Changed

- The database repository is optional.
- `service`, `db` and `testRepo` moved from `config.json` to `pairs.json`. `pair confirm` moves them for existing projects.

### Removed

- `add`. Use `pair add`.

## [0.4.0] - 2026-12-30

First public version.

### Added

- `plan`, `prep`, `build`, `run`, `check` and `gen` convert and write component tests from case files and templates.
- `next` leads an agent or a person step by step.
- `changes` finds new, changed, unfinished and removed endpoints.
- Test conditions with equivalence partitioning, boundary value analysis, branch testing and error guessing.
- `report` writes traceability, coverage, results and residual risks.
- `dbquery` prints masked queries for approved tables, and `init --guard` blocks writing calls of an agent.
- `schema` compares the init schema with the database repository and copies missing objects.
- Example workspace, documentation, and tests on Windows, Linux and Oracle.

[Unreleased]: https://github.com/KienNT792/testferry/compare/v0.14.0...HEAD
[0.14.0]: https://github.com/KienNT792/testferry/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/KienNT792/testferry/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/KienNT792/testferry/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/KienNT792/testferry/compare/v0.10.0...v0.12.0
[0.10.0]: https://github.com/KienNT792/testferry/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/KienNT792/testferry/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/KienNT792/testferry/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/KienNT792/testferry/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/KienNT792/testferry/compare/v0.7.4...v0.8.0
[0.7.4]: https://github.com/KienNT792/testferry/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/KienNT792/testferry/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/KienNT792/testferry/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/KienNT792/testferry/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/KienNT792/testferry/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/KienNT792/testferry/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/KienNT792/testferry/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/KienNT792/testferry/releases/tag/v0.4.0
