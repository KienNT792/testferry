# Pairs

A pair says which component test repository belongs to which service. A database repository can be part of it. All pairs
are in one file, `testferry-projects/pairs.json`.

## See what fits together

```sh
node testferry/bin/testferry.js pair
```

It lists saved pairs, suggestions, and repositories without a partner. A suggestion looks like this:

```text
orders
  service          services/shop/orders-service
  component tests  component-tests/shop/orders-ct
  database         database/orders-db
  evidence         the tests call 12 of 14 endpoints
```

testferry compares the endpoints of each service with the URL paths in the tests and their data files. Names of folders
only decide when the calls do not. When two repositories fit equally well, there is no suggestion.

## Enter a pair

```sh
node testferry/bin/testferry.js pair add
```

It asks for the folders and a name. Paths can start at the workspace or be complete, with `/` or `\`, with or without
quotes. If you enter a folder that holds several repositories, it lists them so that you can choose.

An agent or a script gives everything at once:

```sh
node testferry/bin/testferry.js pair add orders --service services/shop/orders-service --tests component-tests/shop/orders-ct
```

`pair add --all` saves all suggestions and then asks about each of them.

## Confirm

```sh
node testferry/bin/testferry.js pair confirm orders
```

It shows the folders, the number of endpoints that the tests call, and warnings:

| Warning                                          | Meaning                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| the service folder has no HTTP endpoint          | the two folders are probably swapped, or the service only handles messages     |
| no endpoint of the service is named in the tests | probably the wrong repository, or the tests build their URLs in an unusual way |
| the folder also belongs to another pair          | fine when one repository tests several services                                |

Until a person confirms the pair, all other commands refuse to work with it. In a terminal, `confirm` asks. Without a
terminal it needs `--yes`, which an agent must not use on its own. This is a rule in its instructions, not a technical
barrier.

With the first confirmation, testferry makes the folder for templates and cases. If other
projects are finished, it offers to copy their templates and settings. Without questions, name the project:

```sh
node testferry/bin/testferry.js pair confirm payment --like orders
```

The templates still have to be proven for the new project.

## Change or remove

```sh
node testferry/bin/testferry.js pair set orders --tests component-tests/shop/orders-ct-v2
node testferry/bin/testferry.js pair set orders --db ""
node testferry/bin/testferry.js pair remove orders
```

You can also edit `pairs.json`. Write paths with `/`. The value of `confirmed` belongs to the exact folders, so every
change needs a new confirmation.
