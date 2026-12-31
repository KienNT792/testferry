# Commands

```text
testferry <command> [arguments] [options] [-p <project>]
```

`-p` can be left out when there is only one project. Unknown options are errors. In a workspace, use the short
command `tf`, which `init` writes there. It stands for `node testferry/bin/testferry.js`.

## Navigate

| Command                                                     | Effect                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `next [case]`                                               | says who does the next step, and how                                       |
| `status`                                                    | lists all cases and their state                                            |
| `changes [--check]`                                         | lists new, changed, unfinished and removed endpoints                       |
| `report`                                                    | writes `report.md` with traceability, coverage, results and residual risks |
| `help [command]`                                            | prints all commands, or explains one. `--help` works as well               |
| `guide case\|new\|db\|fail\|setup\|explore\|cluster\|stack` | prints the instructions for one kind of step                               |

## Workspace

| Command                                                                                 | Effect                                                                                                                     |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `init [--global]`                                                                       | writes the Kiro skill, with `--global` for all workspaces                                                                  |
| `init --guard[=strict] [--mcp <server>]`                                                | also installs the hook that blocks writing database calls                                                                  |
| `update [<zip or folder>] [--repo <folder>] [--remote <address>] [--no-push] [--force]` | puts a downloaded version into the repository of your company, see [Update](update.md)                                     |
| `reload`                                                                                | brings the Kiro skill and the hook in the workspace to this version                                                        |
| `scan`                                                                                  | lists the repositories of the workspace                                                                                    |
| `pair`                                                                                  | shows saved pairs, suggestions and repositories without a partner                                                          |
| `pair add [name] [--service <folder>] [--tests <folder>] [--db <folder>]`               | saves a pair. Asks for everything that is missing                                                                          |
| `pair add --all`                                                                        | saves all suggestions                                                                                                      |
| `pair set <name> [--service <folder>] [--tests <folder>] [--db <folder>]`               | changes a pair. It has to be confirmed again                                                                               |
| `pair confirm [name] [--yes] [--like <project>]`                                        | shows the evidence and asks for confirmation. `--like` copies the setup of another project                                 |
| `pair remove <name>`                                                                    | forgets a pair                                                                                                             |
| `kit [--write] [--templates] [--force]`                                                 | writes the base class, the templates and the Serenity settings, and adds missing libraries to `pom.xml`, see [Kit](kit.md) |
| `stack [--like <branch or folder>]`                                                     | plans the missing Helm chart, Dockerfile, scripts and Jenkinsfile, see [Setup for Kubernetes](stack.md)                    |
| `stack fill`, `stack set <name>=<value>`                                                | enter the open values                                                                                                      |
| `stack write [--force]`                                                                 | writes the files into the component test repository                                                                        |
| `doctor`                                                                                | checks paths, templates, commands and MCP settings                                                                         |

## Work

| Command                                                            | Effect                                                                                                                                                             |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `explore [--openapi <file>]`                                       | lists the whole API with its tests, and places that may hide an endpoint                                                                                           |
| `plan`                                                             | lists all endpoints, those with an old test first, smallest first                                                                                                  |
| `prep "<METHOD /path>" [--name <case>] [--old <Test,Test#method>]` | writes the work packet and the case file                                                                                                                           |
| `dbquery <case> --where "<TABLE: condition; ...>"`                 | prints masked `SELECT` statements                                                                                                                                  |
| `build <case> [--run] [--force]`                                   | generates the files and checks them                                                                                                                                |
| `run <case>`                                                       | compiles, then runs the test twice                                                                                                                                 |
| `check [case]`                                                     | checks one case or all, without writing files                                                                                                                      |
| `cluster`                                                          | checks the Helm chart, the Dockerfile and the pipeline scripts that run the tests in Kubernetes                                                                    |
| `results <folder> [--build <number>] [--image <tag>]`              | reads the result of a build: JUnit XML or a Serenity report                                                                                                        |
| `gen <case> [--compare] [--force]`                                 | generates the files only, or compares them with existing files                                                                                                     |
| `schema audit`                                                     | compares the init schema with the database repository                                                                                                              |
| `schema show <name> [--db]`                                        | prints one object                                                                                                                                                  |
| `schema add <name,name> [--write]`                                 | copies objects from the database repository to the init schema                                                                                                     |
| `schema pull [<name,name>] [--write]`                              | finds the tables and routines that the service needs in the shared database, with their dependencies, and writes them as files, see [Database access](database.md) |
| `schema pull <name,name> --replace --write`                        | takes a new version of single objects. `--force` allows it on a main branch                                                                                        |

`--force` overwrites files that were edited by hand. `prep` never overwrites a case file.

`results` takes the build number from the variable `BUILD_NUMBER` when `--build` is missing.

`guard [--strict]` is called by the hook, not by people. It reads the tool call from standard input.

## Exit codes

| Code | Meaning                                                                              |
| ---- | ------------------------------------------------------------------------------------ |
| 0    | success                                                                              |
| 1    | testferry works, and found problems: an error in a case, a failed test, open changes |
| 2    | wrong use, or a call that the hook blocked                                           |
| 3    | a bug in testferry. Please report the printed lines                                  |
