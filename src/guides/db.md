# Take test data from a database

Use this when an old test worked with data of SIT or UAT and the seed values are unknown.

1. Take the keys from the old request, for example the order number.
2. Run `dbquery <case> --where "T_ORDER: ID = 5"`. Give conditions for several tables with ";" between them. If tables need approval, stop and show the user the list.
3. Send each SELECT to the database MCP tool exactly as printed. It reads at most 5 rows. Sensitive columns come back as fake values such as T123456.
4. Copy only the rows and columns that the case needs into "seed". Use the fake values as they are, and put the same fake value into the request and the expected body where the old test had the real one.
5. A link marked GUESSED can return wrong rows. Check them against the old expected body.
6. No rows: the data was changed or deleted since. Build the row from the old request and expected body.

Only read from SIT or UAT, never from production. Never use the insert or update rights of the MCP server.

# Structure for the temporary database

Use this when the test repository has no init schema, or when tables or procedures are missing in it and in the DB repository.

1. `doctor` shows "database: Oracle" or "database: PostgreSQL". If the service uses both, ask the user which one holds the test data, and set "dbKind" in config.json to "oracle" or "postgres". Then run `schema pull`. It uses the database MCP server of this workspace by itself. Do not call the MCP tool for this, do not copy DDL or source code by hand, and do not write your own MCP server or script.
2. "initSchema names a file that this branch does not have": set "initSchema": "?" in config.json and run it again. Do not create the file or its folder.
3. NEXT user "dbStructure": show the user the text and stop. Only the user changes `approvals.json`.
4. READ: open `work/schema-pull.md` only if there are WARN lines or more than 60 objects. Tell the user the counts, what was not found, and whole groups of objects that look unrelated to the service. The user can leave them out with "dbIgnore" in config.json.
5. Run `schema pull --write`. The test repository must be on a branch of its own.
6. For each WARN after writing:
   - "builds SQL at run time and names X": check in the file whether X is a table. If so, run `schema pull X --write`.
   - "may contain a password or a key": tell the user the file and line. Do not print the value.
   - "database link", "network", "no body": tell the user. Write a fake only when the user asks.
   - "not found or not visible": try `schema add <name>` from the DB repository, then tell the user.
   - "names X, which testferry does not find" (PostgreSQL): look at X in the code of the function. A variable needs nothing. For a table, tell the user.
   - "needs the extension": tell the user that the image of the database has to contain it.
7. Do not open the files under 70-routines and 80-bodies, they are long. Use `schema show <name>`.
8. "is not readable through this MCP server": tell the user. If the server has a tool that returns DDL, set "dbDdl" in config.json, for example { "name": "get_ddl", "type": "object_type", "object": "object_name", "owner": "owner" }. Do not send the refused query in another form.
9. "cannot tell which tool": set "dbTool" in config.json with the names from the message.
