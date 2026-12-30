# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/KienNT792/testferry/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/KienNT792/testferry/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/KienNT792/testferry/releases/tag/v0.4.0
