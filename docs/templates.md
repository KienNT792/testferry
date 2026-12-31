# Templates

`kit --write` writes a finished set, see [Kit](kit.md). Write your own when the team has a style for the new tests already.

testferry fills your templates and writes the result into the component test repository. `outputs` in `config.json`
says which template makes which file:

```json
{
  "per": "endpoint",
  "template": "templates/data.csv.tpl",
  "path": "src/test/resources/data/{{suite}}.csv"
}
```

`per` is `endpoint` for one file per case file, `case` for one file per case, or `stub` for one file per stub.

## Syntax

| Form                         | Effect                                                  |
| ---------------------------- | ------------------------------------------------------- |
| `{{a.b}}`                    | the value                                               |
| `{{csv a}}`                  | the value, quoted for CSV when needed                   |
| `{{json a}}`, `{{pretty a}}` | the value as JSON, on one line or indented              |
| `{{java a}}`                 | the value for a Java string literal                     |
| `{{xml a}}`                  | the value for XML                                       |
| `{{#list}} ... {{/list}}`    | once per item. For a single value: when it is not empty |
| `{{^x}} ... {{/x}}`          | when the value is empty                                 |
| `{{.}}`                      | the current item                                        |
| `{{@index}}`                 | number of the item from 1                               |
| `{{@first}}`, `{{@last}}`    | true for the first and for the last item                |

A tag for a loop or a condition that stands alone on a line leaves no empty line. A value that does not exist is an
error, so a typing mistake never ends up in a test.

## Values

| Value                                        | Content                                                             |
| -------------------------------------------- | ------------------------------------------------------------------- |
| `suite`, `testClass`                         | name of the case file and of the test class                         |
| `method`, `path`, `handler`                  | the endpoint                                                        |
| `cases`                                      | the cases, see below                                                |
| `dml`, `sharedDml`                           | all `INSERT` statements, and those of `shared.seed`                 |
| `cleanup`                                    | all `DELETE` statements: your own first, then the generated ones    |
| `dmlPairs`, `sharedDmlPairs`, `cleanupPairs` | the same statements in pairs, for files with two statements per row |

Inside `cases`: all fields of the case, and `caseId`, `caseName`, `headerList` (items with `header` and `value`), `dml`,
`dmlPairs`, `cleanup` and `cleanupPairs` of this case.

Inside a file per stub: `stub.method`, `stub.path`, `stub.urlPath` (the path without the query), `stub.query` (the parameters as
an object), `stub.queryList` (items with `name` and `value`), `stub.requestBody`, `stub.status`, `stub.body` and `stubIndex`.

In a pair, `{{csv 0}}` and `{{csv 1}}` are the two statements. The second one is empty when the number is odd.

## Settings

The folders of the repositories are not here but in `pairs.json`. See [Pairs](pairs.md).

| Key in `config.json`                | Meaning                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `tests`, `initSchema`               | old tests and init schema, from the test repository                                                  |
| `firstId`                           | first case id                                                                                        |
| `testClass`                         | name of the test class, for example `{{suite}}Test`                                                  |
| `csvDelimiter`, `csvUnevenRows`     | how `check` reads the generated CSV files                                                            |
| `cleanedTables`                     | tables that a truncate procedure of your stack empties, or `["*"]`                                   |
| `commands.compile`, `commands.test` | shell commands, run in the test repository. An empty `test` means that the test runs elsewhere       |
| `sensitiveColumns`, `publicColumns` | regular expressions that change what `dbquery` masks                                                 |
| `dbKind`                            | `oracle` or `postgres`, when testferry should not decide it. See [PostgreSQL](postgresql.md)         |
| `dbSchema`, `dbMcp`                 | schema prefix and MCP server for `dbquery`                                                           |
| `cluster`                           | `{ "chart": "helm/orders" }` when the tests run in Kubernetes. See [Tests in Kubernetes](cluster.md) |

The [example project](../examples/orders-workspace/testferry-projects/orders/templates) has templates for CSV data,
WireMock stubs and a JUnit 5 class with REST Assured.
