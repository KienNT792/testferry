# Tests in Kubernetes

Many teams run component tests twice: on a developer machine while they write them, and in a cluster such as Amazon EKS as
the official check. testferry supports both with the same files.

It expects this common setup:

1. The pipeline builds the images and installs one Helm release for each build. The release has the service, the
   database, the stubs, the cache and, if needed, a broker.
2. A Kubernetes Job in the release runs the tests.
3. The pipeline waits, publishes the report and decides about the build.
4. The pipeline removes the release, also after a failure.

**testferry does none of this.** It never calls Helm, `kubectl`, Jenkins or AWS and needs no rights there. It checks the
files before and reads the report after.

No chart yet, for example because the pull request with it is not merged? See [Setup for Kubernetes](stack.md).

## Tell testferry about it

In `testferry-projects/<name>/config.json`:

```json
{ "cluster": { "chart": "helm/orders" } }
```

The path starts at the component test repository. New projects get this value when a chart is found.

From then on, a case is finished only when it passed in a build. A run on your machine counts as a first check, and the
report shows it as `PASSED LOCALLY`.

## Before a build

```sh
node testferry/bin/testferry.js cluster
```

It looks for mistakes that do not show up on a developer machine:

| Check                            | Why it matters                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| Files arrive in the cluster      | the init schema, data and stubs must be copied into an image or into the chart               |
| Size                             | Kubernetes allows 1 MiB for a ConfigMap, and Helm stores the whole chart in one Secret       |
| Fixed `localhost`                | every container has its own                                                                  |
| Addresses of shared environments | a test must reach only its own release                                                       |
| Settings of the service          | an address that the chart does not set keeps its default                                     |
| Job repeats a failed run         | the default of `backoffLimit` is 6. The second run works on changed data and hides the first |
| Tests in parallel                | the classes share one database and delete rows before they start                             |
| Release is removed               | also when the build fails                                                                    |
| Something waits                  | until the service, the database and the stubs are ready                                      |
| Broker                           | a service that sends messages needs Kafka or RabbitMQ in the release                         |

testferry reads the files as text and does not render the chart. Values that come from another repository or a shared
library are invisible, so a warning can be wrong. Treat it as a question.

Hosts with a special name can be added as regular expressions:

```json
{ "cluster": { "chart": "helm/orders", "forbiddenHosts": ["\\.corp\\.example\\.com"] } }
```

## After a build

Unpack the report that the pipeline saved, and name the folder:

```sh
node testferry/bin/testferry.js results downloads/serenity --build 128 --image orders-service:1.4.0
```

```text
Build 128: 12 results read
OrderCreate: 9 passed, 1 failed, 1 blocked
  FAILED 100003 createOrderWithSmallestQuantity: expected: <201> but was: <500>
  BLOCKED 100004 createOrderWithLargestValues: java.net.UnknownHostException: orders-128-stubs
```

It reads JUnit XML (Surefire, Failsafe, Serenity) and the JSON files of a Serenity report. For data-driven tests, Serenity
reports a result for each row, and testferry finds the row by the case id.

| Result    | Meaning                                   | Next step                                             |
| --------- | ----------------------------------------- | ----------------------------------------------------- |
| `PASSED`  | proven in the build                       | none                                                  |
| `FAILED`  | the service answered, but not as expected | the agent looks for the cause                         |
| `BLOCKED` | a part of the stack was not reachable     | start the build again. Do not change the test         |
| `NOT RUN` | the build left the case out               | check the filter of the test command, and `@Disabled` |

A result belongs to one version of the files. When a case changes, it waits for the next build. A Serenity report that is
older than the generated files is ignored. JUnit XML has no reliable time, so make sure that you take the right build.

Results are stored in `results.json`. Commit it with the project so that the team sees the same state. `report` names the
build and the image.

In a pipeline, the command returns 1 when a case failed, was blocked or did not run:

```sh
node testferry/bin/testferry.js results target/site/serenity -p orders
```

## Check messages

When the release has a real broker, a test can check what the service sends. This needs a method in the base class of your
tests that waits for a message. Then use it in the template:

```text
{{#messages}}
        verifyMessage("{{java to}}", "{{java body}}");
{{/messages}}
```

`prep` now adds `messages` to each new case, with the topic that it found in the code:

```json
{ "messages": [{ "to": "order-created", "body": { "orderId": "#notNull" } }] }
```

Use `[]` for a case that must not send anything. Without such a template, testferry refuses cases with messages, because
nothing would check them.

Message listeners are still listed only. testferry writes no tests for them.

## One release, one database

The generated files delete the rows of earlier tests before they insert new ones. Two test classes at the same time would
delete the data of each other. Run the classes one after the other inside a release. Different builds do not disturb
each other, because each one has its own release. For that, every object in the chart needs the release name in its name.

The [example](../examples/orders-workspace/orders-component-test/helm/orders) has a complete chart, a
[Dockerfile](../examples/orders-workspace/orders-component-test/Dockerfile) and a sketch of a
[Jenkinsfile](../examples/orders-workspace/orders-component-test/Jenkinsfile).
