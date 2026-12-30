# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/KienNT792/testferry/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/KienNT792/testferry/releases/tag/v0.4.0
