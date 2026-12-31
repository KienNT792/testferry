# Setup of a repository without a Helm chart

Use this when the branch has no Helm chart, Dockerfile or Jenkinsfile for the tests yet, for example because the pull request with the new setup is not merged.

1. Run `stack --like <branch or folder>`. The branch or folder already has the new setup. testferry reads it only to see which parts are needed. It copies nothing. Without such a reference, run `stack`.
2. Show the user the parts, the WARN lines and the list of open values. For each value that has "see <file>:<line>", you may name this place in the reference. Do not enter a value from there yourself.
3. WARN "there is no init schema": run `schema pull` and follow `guide db`, part "Structure". The user may answer the open values in the meantime.
4. NEXT user: the user runs `stack fill`, or tells you the values. Enter only values that the user gave you, with `stack set <name>=<value>`. An empty value means "not needed".
5. Read `stack.json`. Check "env" of "service" and "tests": each address must lead to a part of the release, written as {database}, {redis}, {kafka}, {rabbitmq}, {stubs}, {service}. Tell the user what looks wrong.
6. After the user agreed: `stack write`, then `cluster`.

- Never put a password, token or address of a shared environment into `stack.json`. A real secret is written as `secret:<name>/<key>` and must exist in the namespace. The password of the temporary database is invented.
- EDITED: the user changed this file by hand. Do not use --force.
- "the templates use X, which this branch does not have": the generated tests would not compile. Run `kit` and follow `guide setup`. Do not copy the class from the reference.
- "keep": the file existed before. Do not change it.
- Do not run the scripts in `ci/`. The pipeline does.
