# Set up a repository without a Helm chart

A component test repository that still uses the old approach has no Helm chart and no pipeline for the tests in
Kubernetes. Perhaps a pull request with the new setup exists, but is not merged. `stack` closes this gap: it finds out
which parts are needed, asks a person for the values and writes the files.

```sh
node testferry/bin/testferry.js stack --like origin/feature/new-setup    # plan
node testferry/bin/testferry.js stack code --write                       # classes, Serenity settings, pom.xml
node testferry/bin/testferry.js schema pull --write                      # tables and procedures, if there are none yet
node testferry/bin/testferry.js stack fill                               # enter the values
node testferry/bin/testferry.js stack write                              # write the files
node testferry/bin/testferry.js cluster                                  # check them
```

## What the reference is used for

`--like` names a branch of the test repository, or the folder of another repository. testferry reads it with `git show`
and never checks it out. Without a reference, only the service decides which parts are needed.

| Taken from the reference                                    | Not taken                                       |
| ----------------------------------------------------------- | ----------------------------------------------- |
| which parts exist: database, stub server, cache, broker, CI | files                                           |
| the place where you can look up a value                     | values: images, addresses, namespaces, accounts |
| names of the variables of the test Job                      | contents of these variables                     |

## Classes, settings and pom.xml

The templates use classes that somebody wrote for the new approach, for example a base class and a loader for CSV files.
They have to fit the templates, so testferry does not invent them. `stack code` takes them from the reference:

```sh
node testferry/bin/testferry.js stack code            # show what is missing
node testferry/bin/testferry.js stack code --write
```

| Part      | What is taken                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------- |
| Java      | the classes that the templates name, and those that they use in turn. No converted test            |
| Settings  | `serenity.conf`, `serenity.properties`, JUnit, logging, and files that these classes read by name  |
| `pom.xml` | missing or changed properties, dependencies, plugins, repositories and profiles, as single changes |

`pom.xml` is edited, never replaced. For a branch, testferry compares three states: before the work on the reference,
the reference, and here. A change that only this branch has stays. When both sides changed the same place, it prints
`DIFFERS` and leaves the decision to you. A reference in another folder has no common past, so every different version is
`DIFFERS`.

Check the `WARN` lines before the commit: passwords, and fixed addresses such as those of a shared environment.
`build.gradle` is not edited.

## Other services

Only the service under test runs in the release, with its database, cache and broker. Other services that it calls are not
installed. A stub server answers in their place, with one JSON file for each expected request and its response. The case
file holds them as `stubs`, and `build` writes the JSON files with your template.

## The plan

`stack` writes `testferry-projects/<name>/stack.json`. `"?"` is an open value. You can answer the questions of
`stack fill`, use `stack set service.port=8080`, or edit the file. Run `stack` again at any time. It keeps the answers.

| State    | Meaning                                                                          |
| -------- | -------------------------------------------------------------------------------- |
| `create` | the service uses the part, and testferry will write it                           |
| `ASK`    | only the reference has the part. You decide whether this service needs it        |
| `keep`   | the file exists already and was not written by testferry. It will not be touched |
| `no`     | nothing uses the part                                                            |

An existing `Dockerfile` or `Jenkinsfile` of the old approach stays as it is. The new one gets the ending
`.component-test`.

### Variables of the service and the tests

`env` replaces every address in the settings of the service with a part of the release:

```json
{
  "service": {
    "env": {
      "DB_URL": "jdbc:oracle:thin:@{database}:1521/{dbService}",
      "PRICE_SERVICE_URL": "http://{stubs}:{stubsPort}/prices",
      "API_KEY": "secret:orders-test/api-key"
    }
  }
}
```

| Text                                                                | Becomes                                          |
| ------------------------------------------------------------------- | ------------------------------------------------ |
| `{service}` `{database}` `{stubs}` `{redis}` `{kafka}` `{rabbitmq}` | the host name of the part in this release        |
| `{port}` `{stubsPort}` `{dbUser}` `{dbPassword}` `{dbService}`      | the value entered for it                         |
| `{mqUser}` `{mqPassword}`                                           | the account of the temporary RabbitMQ            |
| `secret:<name>/<key>`                                               | a value of a Secret that exists in the namespace |

Check this list. testferry sees only the settings in the repository, not those of a configuration server.

## The database

The temporary database needs an init schema. When the repository has none, `stack` says so. Then `schema pull` takes the
needed tables and procedures from the shared database, see [Database access](database.md#structure-tables-and-procedures).

At its first start the container runs `grants.sql` as an administrator and `init.sql` as the user of the tests. The log
ends with the result, and `ci/test.sh` copies it into the report:

```text
INVALID PACKAGE BODY PKG_FEE: PLS-00201: identifier 'PKG_LIMIT' must be declared
init schema loaded, 0 errors, 1 invalid objects
```

## The files

`stack write` refuses to work on `master`, `main` or `develop`, and never replaces a file that it did not write or that
somebody changed. Use `--force` to do it anyway.

| File                    | Purpose                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `helm/<name>/`          | the service, the needed parts and a Job that runs the tests                             |
| `Dockerfile`            | image with the tests, the init schema and the stubs                                     |
| `ci/env.sh`             | names and addresses. Variables of the pipeline win                                      |
| `ci/build-image.sh`     | builds and pushes the image. `MAVEN_SETTINGS` may name a `settings.xml`                 |
| `ci/install.sh`         | installs one release for this build and prints the logs when it does not start          |
| `ci/test.sh`            | waits for the Job, copies the report and the logs, returns the result                   |
| `ci/uninstall.sh`       | removes the release                                                                     |
| `ci/wait.sh` and others | run inside the cluster: wait for a part, load the schema, join the stubs, run the tests |
| `Jenkinsfile`           | calls the scripts. `SERVICE_IMAGE` is its parameter                                     |

The init schema and the stubs travel inside the image of the tests, so the limit of 1 MiB for a ConfigMap does not matter.

The agent of the pipeline needs `docker`, `helm`, `kubectl` and, for EKS, `aws`. In the namespace it needs the right to
create and delete the objects of the chart, to read logs and to run `kubectl exec`. The report is copied with it.

## What it cannot do

- It knows no second database of another kind, for example SQL Server next to Oracle. It names it and leaves its variables
  open. Add a container of your own to the chart.
- It writes no Java code of its own. `stack code` takes the classes from a reference. Without one, you write them.
- It knows Oracle, Redis, Kafka, RabbitMQ, Mountebank and WireMock. The variables of the Kafka part fit the image
  `apache/kafka`, those of the database fit `gvenzl/oracle-xe` and `gvenzl/oracle-free`. Other images may need other
  names in `values.yaml`.
- A login to a registry, notifications and shared libraries of your Jenkins are missing in the `Jenkinsfile`.
