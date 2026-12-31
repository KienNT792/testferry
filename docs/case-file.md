# Case file

`prep` writes `cases/<name>.json`. Everything that needs a decision is `"?"`. `build` refuses to generate files while
a `"?"` is left. A complete example is
[`OrderCreate.json`](../examples/orders-workspace/testferry-projects/orders/cases/OrderCreate.json).

## Fields of the file

| Field         | Meaning                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `endpoint`    | method and path, as `prep` found them                                                                                                                         |
| `oldTests`    | old tests that this file replaces, as `Class#method`                                                                                                          |
| `notes`       | where an assertion is covered that testferry cannot match itself, for example `"A4": "expected.body.id"`. `notes.messages` says how sent messages are covered |
| `skipped`     | test conditions that are left out, with the reason                                                                                                            |
| `cleanup`     | `DELETE` statements for rows that the service writes. They run before the generated ones                                                                      |
| `shared.seed` | rows that several cases use                                                                                                                                   |
| `cases`       | the test cases                                                                                                                                                |

## Fields of a case

| Field           | Meaning                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | unique in the whole project                                                                                                                 |
| `name`          | name of the test method                                                                                                                     |
| `oldTest`       | the old test that this case replaces, or `null`                                                                                             |
| `covers`        | ids of the test conditions that the case checks. See [Test design](test-design.md)                                                          |
| `request`       | `path`, `headers`, `body`                                                                                                                   |
| `expected.from` | the test basis: `old test`, `spec <ticket and criterion>` or `observed`                                                                     |
| `expected.code` | HTTP status                                                                                                                                 |
| `expected.body` | JSON or text. Use `""` for no body. For `"#notNull"` and `"#any"` see [Kit](kit.md#expected-values)                                         |
| `seed`          | rows for this case                                                                                                                          |
| `stubs`         | answers of other services: `name`, `method`, `path` (with the query), `requestBody` (only if the body decides the answer), `status`, `body` |
| `messages`      | messages that the service must send: `to` (topic, or exchange and key) and `body`. See [Tests in Kubernetes](cluster.md#check-messages)     |

You can add your own fields and use them in a template.

## Seed rows

```json
{ "table": "ACCOUNT", "row": { "ID": 1, "TIER": "GOLD", "CREATED_AT": "2026-01-31 10:00:00" } }
```

testferry writes the `INSERT` and `DELETE` statements, sorts them by foreign key and formats each value for its column
type.

- Dates are `"2026-01-31"` or `"2026-01-31 10:00:00"`.
- `"sql:SYSDATE"` inserts an SQL expression, `"sql:now()"` in PostgreSQL.
- For `boolean`, arrays and JSON see [PostgreSQL](postgresql.md#seed-rows).
- `"keep": true` next to `row` is for shared settings, for example a table with configuration. testferry inserts the row only
  when it is missing (`INSERT ... SELECT ... WHERE NOT EXISTS`) and never deletes it, so other tests keep working.
- For a table without a primary key, add `"key": ["ID"]` next to `row`. testferry uses these columns to delete the row, or to
  find it for `keep`. Without `key`, there is no `DELETE`, and every run adds the row again.

## Existing files

`{ "$file": "src/test/resources/create-order.json" }` loads a file of the test repository as request or expected body.

## Approvals

Some decisions belong to a person. testferry stops until they are in `approvals.json`:

| Key         | Example                       | Meaning                                                                                |
| ----------- | ----------------------------- | -------------------------------------------------------------------------------------- |
| `templates` | `true`                        | the templates produce what the team writes by hand                                     |
| `fakes`     | `["PRC_CANCEL_ORDER"]`        | this routine of the init schema is a fake, and that is accepted                        |
| `lost`      | `["OrderCreate.A4"]`          | this assertion of the old test is given up                                             |
| `observed`  | `["OrderCreate.100005"]`      | the expected values of this case came from the running service                         |
| `dbTables`  | `["ACCOUNT"]`                 | the agent may read this table through `dbquery`                                        |
| `ignored`   | `{"GET /ping": "monitoring"}` | this endpoint needs no test, or this place hides none. See [The whole API](explore.md) |

## Old tests that use helpers

An old test often does not name the address itself. It creates a question or a task, and a helper class sends the request:

```java
actor.should(seeThat(new GetOrderQst(5), new OrderMatcher("NEW")));
```

testferry follows such a test through the helper classes, in the test repository and in libraries. It reads the libraries
from the local repository of Maven (also the one named in `~/.m2/settings.xml`) or Gradle. It takes the version of the
build file, then the newest one. The compiled class is enough. If there is a jar with sources, the packet shows the source.

- `plan` writes `work/old-tests.md`: each old test, its endpoint and how it was found.
- The packet shows the code of the classes that the test uses, because a matcher compares more than its name says.
- Helpers that make checks of their own are listed as assertions, so they cannot get lost.

In `config.json`:

```json
{
  "libraries": ["../libs/automation-3.0.jar"],
  "oldTests": { "GET /api/v1/orders/{id}": ["GetOrderTest", "OrderTest#readsAnOrder"] }
}
```

`libraries` names jars or folders that are not in the local repository. `oldTests` names the tests of an endpoint when
testferry cannot find the address, for example because it is put together at run time.
