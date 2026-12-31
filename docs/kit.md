# What the new tests need: the kit

A generated test needs more than its data: a class that sends the request, something that loads the CSV file into the
database, a comparison of JSON, templates, settings for the report and a few libraries. In a repository with only old tests
none of this exists. `kit` writes it, so that nobody has to build it by hand or take it from another branch.

```sh
node testferry/bin/testferry.js kit                       # shows what would change
node testferry/bin/testferry.js kit --write               # writes it
node testferry/bin/testferry.js kit --templates --write   # also replaces templates that you have already
```

If your team has a style of its own for the new tests, do not use the kit. [Write templates](templates.md) for that style.

## What it writes

| Place                                   | Content                                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `<package>.component.ComponentTest`     | base class: addresses from the environment, the request, the check of status and body                |
| `<package>.component.TestData`          | runs the SQL statements of a CSV file through JDBC in one transaction                                |
| `<package>.component.JsonCheck`         | compares the expected fields and names every difference                                              |
| `src/test/resources/serenity.conf`      | only when the repository has no settings for Serenity                                                |
| `pom.xml`                               | **edited**: only libraries and the report plugin that are missing are added. The rest stays as it is |
| `testferry-projects/<name>/templates`   | templates for the CSV file, the stubs and the test class                                             |
| `testferry-projects/<name>/config.json` | `outputs`, `csvDelimiter`, and the commands if they are still open                                   |

The classes belong to your repository from now on. Change them as you like, for example for a login. `kit` shows such a
file as `EDITED` and leaves it alone. Templates of your own are replaced only with `--templates`, and the old ones move to
`templates-old/`. On `master`, `main` and `develop` it writes nothing.

## How it decides

- **JUnit 4 or 5**: what the old tests import.
- **Package**: the package that all old tests share, and `component` below it. So one filter runs only the new tests.
- **Libraries**: testferry reads `pom.xml`, its parents and the libraries that come with them from the local Maven
  repository. What is there already, or what the old tests use already, is not added again.
- **Versions**: the version of the same family in your project, then the newest one that Maven has downloaded. If neither is
  known, it asks. testferry never invents a version, because your company may not offer it.
- **Stubs**: the stub server in `stack.json`, otherwise Mountebank.

Each of these can be set in `config.json`:

```json
{
  "kit": {
    "junit": 5,
    "serenity": true,
    "package": "com.example.orders.component",
    "stubs": "mountebank",
    "versions": { "net.serenity-bdd:serenity-core": "4.2.9" }
  }
}
```

## Variables

| Variable                           | Default                                     |
| ---------------------------------- | ------------------------------------------- |
| `SERVICE_URL`                      | `http://localhost:8080`                     |
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | the Oracle container on your machine, `app` |

The Job written by [`stack`](stack.md) sets them. On your machine `-DSERVICE_URL=...` works as well.

## Expected values

`expected.body` holds only the fields that matter. Further fields in the response are allowed, lists must have the same
length and order, and `1.50` equals `1.5`.

| Value        | Accepts                                                         |
| ------------ | --------------------------------------------------------------- |
| `"#notNull"` | every value except `null`, for example a generated id or a time |
| `"#any"`     | everything, also a missing field                                |

## Other services

Other services are neither built nor installed. Each call that the service makes to them is a stub: one JSON file with the
request that it fits and the response that it returns. The values come from `stubs` in the [case file](case-file.md). When
no stub fits, the stub server answers 404, so a missing stub does not stay unnoticed.

## Limits

- Maven only. For Gradle, write templates of your own.
- The kit does not know your login. If the service checks a token, add it to `request()` in `ComponentTest`.
- With Serenity it uses REST Assured, not Screenplay classes of your company. The old tests keep theirs.
