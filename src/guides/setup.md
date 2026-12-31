# Set up a project

Two ways lead to templates. Choose the first one when the repository holds only old tests.

## No converted test yet: the kit

1. `kit` shows the plan: base class, templates, Serenity settings and the libraries that pom.xml lacks. Show it to the user.
2. "add the versions": ask the user which versions the company uses. Do not guess, and do not take them from the internet.
3. "The project has its own templates": the user decides whether `kit --templates` replaces them.
4. `kit --write`, then compile with the printed command. Fix an error in pom.xml or in the new classes, and tell the user what you changed. Never replace pom.xml by another one.
5. Does the service need a login or a fixed header? The old tests show it. Add it to `request()` in ComponentTest.
6. NEXT user: the user approves the templates.

Never copy classes, templates or parts of pom.xml from another branch. A branch of QA only shows which parts are needed.

## The team has converted tests

The templates must produce exactly what QA writes by hand.

1. Set the open values in config.json. The folders of the repositories are in pairs.json, change them only with `pair set`. "tests", "initSchema" and the output paths start at the component test repository.
2. If the templates are still the samples and a finished project of this workspace tests in the same way, copy its `templates/` and the matching settings of its config.json. Then continue with step 6.
3. Read one complete converted test of QA as the reference: its CSV, its stubs and its test class. If the user holds back tests to prove the result later, do not read those.
4. Replace the three sample templates. Put fixed parts (imports, base class, truncate procedure, cache clearing) into the template as plain text. Add or remove entries in "outputs" when QA uses other files.
5. Set "commands.compile" and "commands.test" ({{testClass}} is one test class). They run in the component test repository. For `dbquery`, set "dbSchema" if the tables need a schema prefix. Set "commands.test" to "" when the stack runs only on the server. List tables that the truncate procedure empties in "cleanedTables", or ["*"] for all.
6. Run `doctor` until it shows no ERROR.
7. Prove it: run `prep` for the endpoint of the reference test, fill the case with the data of the QA files, then run `gen <name> --compare`. It writes nothing and lists the differences. Fix the templates until only names, order and formatting differ.
8. Show the user the remaining differences and everything the templates cannot express. The user approves the templates.

Template syntax:
{{a.b}} value, {{csv a}} {{json a}} {{pretty a}} {{java a}} {{xml a}} escaped value,
{{#list}}...{{/list}} loop or "if not empty", {{^x}}...{{/x}} if empty,
{{.}} current item, {{@index}} from 1, {{@first}} and {{@last}} true for this item.

Values: suite (name of the case file), testClass, method, path, handler, cleanup, cleanupPairs, dml, dmlPairs, sharedDml, sharedDmlPairs, cases[] with id, name, request.path, request.headers, request.body, expected.code, expected.body, seed, stubs, dml, dmlPairs, cleanup, cleanupPairs.
In a pair, {{csv 0}} and {{csv 1}} are the two SQL statements of one CSV row.
headerList of a case has one item with header and value for each request header.
Inside cases, "name" is the case name. caseId and caseName also work inside a stub.
A template with "per": "stub" also has stub.method, stub.path, stub.urlPath, stub.query, stub.queryList, stub.requestBody, stub.status, stub.body, stubIndex. "per": "case" writes one file for each case.
You may add your own fields to a case and use them in a template.
