# Setup of a repository without a Helm chart

Use this when the branch has no Helm chart, Dockerfile or Jenkinsfile for the tests yet, for example because the pull request with the new setup is not merged.

1. Run `stack --like <branch or folder>`. The branch or folder already has the new setup. testferry reads it to see which parts are needed. Only `stack code` takes files from it. Without such a reference, run `stack`.
2. Show the user the parts, the WARN lines and the list of open values. For each value that has "see <file>:<line>", you may name this place in the reference. Do not enter a value from there yourself.
3. WARN "parts of the Java setup are missing": run `stack code` and show the user the list with every DIFFERS and WARN line. After the user agreed, run `stack code --write`, then compile. It edits the existing pom.xml. Do not copy classes or edit pom.xml by hand.
4. WARN "there is no init schema": run `schema pull` and follow `guide db`, part "Structure". The user may answer the open values in the meantime.
5. NEXT user: the user runs `stack fill`, or tells you the values. Enter only values that the user gave you, with `stack set <name>=<value>`. An empty value means "not needed".
6. Read `stack.json`. Check "env" of "service" and "tests": each address must lead to a part of the release, written as {database}, {redis}, {kafka}, {rabbitmq}, {stubs}, {service}. Tell the user what looks wrong.
7. After the user agreed: `stack write`, then `cluster`.

- Never put a password, token or address of a shared environment into `stack.json`. A real secret is written as `secret:<name>/<key>` and must exist in the namespace. The password of the temporary database is invented.
- EDITED: the user changed this file by hand. Do not use --force.
- "X is in neither the reference nor a library": the generated tests would not compile. Tell the user, and write the class only when the user asks.
- DIFFERS: this branch and the reference changed the same place. Show both to the user. Do not decide.
- Other services are never installed. Their answers are JSON stubs, written by `build` from "stubs" of the case file.
- "keep": the file existed before. Do not change it.
- Do not run the scripts in `ci/`. The pipeline does.
