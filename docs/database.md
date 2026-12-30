# Database access

testferry never connects to a database. It prints queries that an agent or a person runs, for example through an MCP
server.

## Why it is needed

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
variables. Tokens and passwords are masked in packets, logs and comparisons.
