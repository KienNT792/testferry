# Getting started

This guide takes one project from an empty workspace to the first finished test. All commands run in the
workspace folder. On Windows they work in `cmd` and PowerShell.

## 1. Put the folders together

The `testferry` folder lies in the same workspace as your repositories. Their folder structure does not matter:
services and tests can lie side by side or in separate folders.

Without Git access, download the ZIP file from GitHub, unpack it and rename the folder to `testferry`.

testferry looks for the workspace in this order: the variable `TESTFERRY_WORKSPACE`, the nearest parent folder with
`testferry-projects`, the nearest folder above the tool with `.kiro`, then the folder above the tool.

## 2. Pair the repositories

```sh
node testferry/bin/testferry.js init
node testferry/bin/testferry.js pair
node testferry/bin/testferry.js pair add
```

`init` writes a skill for the Kiro agent to `.kiro/skills/testferry`. `pair` suggests which service and which component
test repository belong together. `pair add` asks for the folders, shows the evidence and asks for your confirmation.
See [Pairs](pairs.md) for changes and for many repositories at once.

## 3. Set up the templates

`next` now asks for the templates. This is the only step that needs real work, and it happens once per project.

1. Choose one component test that your team considers good.
2. Rewrite the three files in `testferry-projects/orders/templates` so that they produce such files.
3. Set the output paths and the commands in `testferry-projects/orders/config.json`.
4. Run `doctor` until it shows no `ERROR`.
5. Prove the templates: `prep` the endpoint of the good test, fill its case file with the same data, and run
   `gen <case> --compare`. It writes nothing and lists the differences.
6. Set `"templates": true` in `approvals.json` when only names, order and formatting differ.

See [Templates](templates.md) and the finished project in
[`examples/orders-workspace`](../examples/orders-workspace/README.md).

## 4. Check the list of the API

```sh
node testferry/bin/testferry.js explore
```

It lists every endpoint with its tests, and places that may hide more. `next` leads you through the open places before
it starts new tests. See [The whole API](explore.md).

## 5. Convert or write a test

Ask the agent, or do it by hand:

```sh
node testferry/bin/testferry.js next
```

It prints who does the next step, what to read, what to edit and what to run. Repeat until it says that the case is
finished.

- For an old test, the expected values come from its assertions.
- For a new endpoint, they come from the specification. See [Test design](test-design.md).

## 6. Keep the tests up to date

```sh
node testferry/bin/testferry.js changes
```

This compares the service with the last known state and lists new, changed and removed endpoints.
`changes --check` exits with 1 when something is open, so you can use it in a pipeline.

## What to commit

| Path in `testferry-projects/<name>`                               | Commit                                               |
| ----------------------------------------------------------------- | ---------------------------------------------------- |
| `config.json`, `approvals.json`, `templates/`, `cases/`, `locks/` | yes, in a private repository of your team            |
| `pairs.json` (in `testferry-projects`)                            | yes, together with the projects                      |
| `apis.md`, `known.json`, `report.md`                              | yes, if you want to share the state                  |
| `work/`                                                           | no: packets, logs and queries. It is in `.gitignore` |

This folder describes your internal systems. Never put it into a public repository.

## Update testferry

Replace the `testferry` folder and run `init` again. Your data lies outside this folder and stays as it is.
