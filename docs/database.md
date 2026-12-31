# Database access

There are two kinds of access, both through the database MCP server that your workspace has already:

| What                                                | Who sends the queries                                               | What is read                                   |
| --------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------- |
| test data, `dbquery`                                | the agent, with SQL that testferry prints                           | at most 5 masked rows of approved tables       |
| structure for the temporary database, `schema pull` | testferry, with the same MCP server as in `.kiro/settings/mcp.json` | columns, keys, sequences and code. Never a row |

## Test data: why it is needed

Old tests often use data of a shared environment. To rebuild it locally, you need the rows behind an order number in
the old request.

## Masked queries

```sh
node testferry/bin/testferry.js dbquery OrderGet --where "CUSTOMER_ORDER: ID = 5"
```

- It prints only `SELECT` statements, with at most 5 rows per table.
- It follows foreign keys to the other tables of the endpoint. A link that is only a guess is marked `GUESSED`.
- Columns that look sensitive are replaced inside the database: names, phone numbers, addresses, account and card
  numbers, notes and more. Equal values give equal fake values, so keys still match.
- Large objects are left out.
- `--where` accepts simple conditions only.

Every table needs approval once. The first call shows the masked and the plain columns, and stops. Check the list, add
missing columns to `sensitiveColumns`, then add the table to `dbTables` in `approvals.json`.

Masking works by column name. It cannot see personal data in a column with a harmless name. The check of the list
is therefore the important step.

The fake values are hashes, not anonymous data. Somebody with access to the database could find the original of a short
value by trying all possibilities. Treat the results as internal.

## Structure: tables and procedures

The database container of the tests needs the tables and procedures that the service uses. When the test repository does
not have them yet, take them from the shared database:

```sh
node testferry/bin/testferry.js schema pull            # find out what is needed
node testferry/bin/testferry.js schema pull --write    # write the files
```

testferry starts from the tables, routines and sequences in the code of the service. Then it follows what they need to
compile: other tables and packages, views, types, triggers, parents of foreign keys, and synonyms. The rest of the shared
schema stays there.

A person approves this once with `"dbStructure": true` in `approvals.json`, because testferry starts the MCP server itself
and Kiro does not ask for each call. There is a reason for that. Code of thousands of lines would cost many tokens on its
way through an AI model, and could come out changed. The agent only starts the command and sees names and counts.
testferry sends nothing but `SELECT` on the views `ALL_*` of Oracle or the catalog `pg_catalog` of PostgreSQL.

The rest of this section describes Oracle. The differences are under
[PostgreSQL](postgresql.md#the-files-of-schema-pull).

Some servers refuse queries with words such as `DBMS_XMLGEN`. testferry respects that. It then reads other columns of the
dictionary, and asks the tool of the server that returns DDL, for example `get_ddl`, for defaults, checks and indexes. What
stays unknown is a `WARN` line.

### The files

Without an init schema, a folder `db/schema` is created in the test repository and entered as `initSchema`:

```text
db/schema/
  init.sql            starts all files in the right order
  grants.sql          rights on packages of Oracle, for an administrator of the temporary database
  10-types/  20-sequences/  30-tables/  40-foreign-keys/  50-synonyms/
  60-views/  70-routines/  80-bodies/  90-triggers/
```

Each object has its own file. If your init schema is one file, the objects are added at its end. The setup of
[`stack`](stack.md) loads both forms and prints the objects that do not compile.

These things are different from the shared database on purpose:

- All objects lie in one schema, and the names of the old owners are gone.
- No partitions, storage settings and comments, and only unique indexes. Disabled triggers and constraints are left out.
- Sequences start at the beginning. Their current value is data of the shared database.
- A materialized view becomes a table.

### What needs a look

`WARN` lines and `work/schema-pull.md` name what testferry cannot solve:

| Message                                 | What to do                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| not found or not visible                | the database user of the MCP server has no right to see it. Ask for it, or take it from the DB repository |
| exists in several schemas               | set `dbSchema` in `config.json`                                                                           |
| builds SQL at run time                  | tables that appear only in texts are named. Add them with `schema pull <name,name> --write`               |
| is not readable through this MCP server | complete the file by hand, or name the DDL tool with `dbDdl`                                              |
| uses a database link                    | write a table or a fake by hand                                                                           |
| may contain a password or a key         | remove it before you commit                                                                               |
| too many objects                        | leave some out with `"dbIgnore": ["PKG_REPORT_.*"]` in `config.json`. What uses them will not compile     |

Files that exist are never replaced, so fakes stay. `schema pull <name> --replace --write` takes a new version of one object.

### If testferry does not find the right tool

With several database servers, testferry takes the one whose name fits the database, for example `postgres-sit`. Otherwise
set `dbMcp`.

It looks for the one tool of the server that reads and has an argument such as `sql` or `query`. Otherwise name it in
`config.json`:

```json
{
  "dbMcp": "oracle-db",
  "dbTool": {
    "name": "run_sql",
    "sql": "statement",
    "args": { "connection": "SIT" },
    "before": [{ "name": "connect", "args": { "connection_name": "SIT" } }]
  }
}
```

`dbDdl` names the tool for DDL and its arguments in the same way:

```json
{ "dbDdl": { "name": "get_ddl", "type": "object_type", "object": "object_name", "owner": "owner" } }
```

## Hook against writing

```sh
node testferry/bin/testferry.js init --guard
```

This installs a Kiro hook in front of the database MCP server. It blocks calls that write, lock or run code, and calls
that it cannot read. With `--guard=strict` it allows only queries that `dbquery` printed.

The hook is a safety net, not a security boundary:

- It works only for the agent in Kiro, and only for the servers in the hook file.
- Kiro blocks a call when the hook exits with code 2. When the hook cannot start at all, for example because Node.js is
  missing, the call may pass.
- A function that is called in a `SELECT` can still change data. The hook knows the usual packages, not yours.

**Use a database user with read-only rights.** Only that is reliable.

## Secrets

`doctor` reads the names and approval settings of MCP servers. It never prints commands, arguments or environment
variables. `schema pull` uses them to start the server, as Kiro does. Tokens and passwords are masked in packets, logs and comparisons.
