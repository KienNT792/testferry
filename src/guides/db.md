# Take test data from a database

Use this when an old test worked with data of SIT or UAT and the seed values are unknown.

1. Take the keys from the old request, for example the order number.
2. Run `dbquery <case> --where "T_ORDER: ID = 5"`. Give conditions for several tables with ";" between them. If tables need approval, stop and show the user the list.
3. Send each SELECT to the database MCP tool exactly as printed. It reads at most 5 rows. Sensitive columns come back as fake values such as T123456.
4. Copy only the rows and columns that the case needs into "seed". Use the fake values as they are, and put the same fake value into the request and the expected body where the old test had the real one.
5. A link marked GUESSED can return wrong rows. Check them against the old expected body.
6. No rows: the data was changed or deleted since. Build the row from the old request and expected body.

Only read from SIT or UAT, never from production. Never use the insert or update rights of the MCP server.
