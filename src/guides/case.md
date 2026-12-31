# Fill a case file

Replace every "?" with a value. Take the values from the packet. Delete keys that the case does not need.

- expected.from: "old test", or "spec <ticket and criterion>", or "observed".
- covers: ids of the "Test conditions" in the packet that the case checks. For an old test they are optional.
- seed: rows as JSON. testferry writes INSERT and DELETE and sorts them by foreign key. Remove tables that the case does not need. Dates are "2026-01-31" or "2026-01-31 10:00:00". Use "sql:SYSDATE" for an SQL expression, "sql:now()" in PostgreSQL. In PostgreSQL also true/false for boolean, a list for an array, an object for json.
- "keep": true next to "row": for shared settings that other tests need too, or that the init schema may already have. testferry inserts such a row only when it is missing, and never deletes it. Use it when QA writes INSERT ... WHERE NOT EXISTS.
- "key": ["ID"] next to "row": for a table without a primary key. testferry then uses these columns for DELETE and for "keep". Without it, such a row is added again in every run.
- shared.seed: rows that several cases use, written once.
- cleanup: extra DELETE statements for rows that the service itself writes. They run before the generated ones.
- {"$file": "path/from/the/test/repository.json"}: use an existing file as request or expected body. Prefer this to copying a large body.
- notes.messages: how the test covers Kafka or RabbitMQ messages, if the endpoint sends any.
- notes: for each assertion marked NOTE NEEDED, say where it is covered, for example "A3": "expected.body.items". If it cannot be carried over, write "LOST: reason". Only the user can approve it.
- stubs: the answers of other services. The old tests called the real ones, so their answers are not in the old test: derive them from the old expected body and the code path. Remove a stub from a case in which the call does not happen. Write the query into "path". Add "requestBody" with the fields that decide the answer when two stubs differ only in the body.
- expected.body with the kit: write only the fields that matter. "#notNull" fits a generated id or a time, "#any" fits everything. Use them only where the value really changes from run to run.

If a value is still unclear, open only the line ranges under "Code path". If it stays unclear, ask the user. Do not guess a business value.

Fix each ERROR of `build` in the case file. Fix each WARN too, or tell the user why it is fine.

Old tests with helpers from a library (Serenity Screenplay, step classes):

- The packet shows the code of these classes under "Code in libraries". "compiled" is a list of the texts, fields and calls of the class in the order of the code, not Java. A comparison is a value next to a call such as equals or statusCode.
- `seeThat(new XQst(), new YMatcher(...))` is one assertion, but YMatcher may compare many values. Put every value that it compares into "expected", and list all of them in the note of this assertion.
- "checks something inside" is a helper that makes assertions of its own. Treat it in the same way.
- WARNING "library that testferry cannot find": you do not know what is checked. Stop and ask the user for the jar. Never write a note such as "checked by the matcher".
- "Old tests" is 0 in the plan, but there are tests: read `work/old-tests.md`. Show the user the guesses by name. After the user agreed, write them into "oldTests" of config.json: { "GET /orders": ["GetOrderTest"] }.
