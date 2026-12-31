# Services with PostgreSQL

All commands work with PostgreSQL as they do with Oracle. testferry finds out which database a service uses, from its
settings and its build file. `doctor` shows it:

```text
ok    database: PostgreSQL
```

## When a service uses two databases

testferry fills, copies and starts one database per project. With Oracle and PostgreSQL in one service, it takes Oracle.
Set the other one in `config.json`:

```json
{ "dbKind": "postgres" }
```

`stack` and `doctor` name the other database and leave its variables open. Set `dbKind` before `kit`, `schema pull` and
`stack`, because their files depend on it.

## What is different

| Step          | PostgreSQL                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| test data     | names keep their schema and their quotes, `OVERRIDING SYSTEM VALUE` for `GENERATED ALWAYS` identity columns, no `FROM DUAL`                         |
| `dbquery`     | `LIMIT 5`, and fake values from `hashtext`                                                                                                          |
| `schema pull` | reads `pg_catalog`, PostgreSQL 11 or newer. It needs no tool for DDL                                                                                |
| `kit`         | adds `org.postgresql:postgresql`, and `DB_URL` is `jdbc:postgresql://localhost:5432/app` by default                                                 |
| `stack`       | port 5432, the variables `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` of the official image, and the folder `/docker-entrypoint-initdb.d` |

`stack` keeps `currentSchema` in the address of the service and drops the other options, for example those for SSL.

## Seed rows

```json
{
  "table": "ACCOUNT",
  "row": {
    "ID": 1,
    "ACTIVE": true,
    "TAGS": ["a", "b"],
    "DETAILS": { "level": 2 },
    "DISPLAYNAME": "Test",
    "CREATED_AT": "2026-01-31 10:00:00",
    "UPDATED_AT": "sql:now()"
  }
}
```

Upper and lower case do not matter in a case file. testferry writes a name such as `"displayName"` as the schema has it.
`true` and `false` are for `boolean`, a list is for an array, and an object is for `json` or `jsonb`. `build` checks numbers,
lengths, `boolean` and `uuid`, and refuses a value for a computed column.

## Migrations as the database repository

Many services keep their schema as Flyway migrations. They can stand for the database repository:

```sh
node testferry/bin/testferry.js pair set orders --db orders-service/src/main/resources/db/migration
```

testferry reads the files in the order of their versions. It follows `ADD`, `DROP`, `TYPE`, `SET DEFAULT` and `SET NOT NULL`
of columns, but not renamed tables or columns.

## The files of `schema pull`

```text
db/schema/
  init.sql            starts all files in the right order with psql
  00-schemas/  01-settings/  02-extensions/  10-types/  20-sequences/  25-routines/
  30-tables/  40-foreign-keys/  60-views/  70-routines/  90-triggers/
```

- Objects stay in their schemas. `01-settings` sets the search path of the shared connection for the database user.
- Functions come before the tables, because a default or a check may call them. A function that has a table in its
  signature, or a body in standard SQL, comes after the views.
- PostgreSQL does not record which tables the code of a function uses. testferry reads them from the code. `WARN` names what
  it cannot find: it may be a variable, or a table that is missing.
- Extensions of the official image are created. For others, `WARN` says that the image has to contain them.
- A partitioned or foreign table becomes a plain table. Row security, rules, comments and rights are left out.

## Limits

- The hook against writing knows the functions of PostgreSQL that change something. A function of your own that is called in
  a `SELECT` can still change data. Use a database user with read-only rights.
- `POSTGRES_USER` is an administrator of the temporary database. A test does not show that the service lacks a right.
- The schema of an entity (`@Table(schema = "...")`) is not compared. When two schemas have a table of the same name,
  testferry uses the last one of the init schema.
