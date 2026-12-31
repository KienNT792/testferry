# Tests that run in Kubernetes

The tests run as a Job in a Helm release that a pipeline installs for each build and removes afterwards. You never deploy: do not run helm, kubectl or aws, and do not change the chart or the pipeline unless the user asks for it.

Before the build: run `cluster`. It reads the chart, the Dockerfile and the scripts.

- ERROR: the tests cannot work in the cluster. Tell the user the file and the reason.
- WARN: open the file at the given line. If the warning is wrong, say why. If it is right, tell the user.

After the build: the user unpacks the report of the build and names the folder. Run `results <folder> --build <number>`.

- FAILED: read the log after READ. Then use `guide fail`. The stack of the build is already gone, so work from the log, the case file and the stubs.
- BLOCKED: a part of the stack was not reachable. The test proves nothing. Never change a test because of it. The user starts the build again.
- NOT RUN or SKIPPED: the build did not execute the case. Compare the class name with the filter of the test command, and look for tags or @Disabled.
- "ignored, the build ran before the files were generated": the report is old. Ask for the result of a newer build.

Messages: Kafka and RabbitMQ are real in the release. If the templates have {{#messages}}, each case has "messages": a list of {"to", "body"}. Take the body from the specification or the old test. Use [] for a case that must not send anything.

After a fix, `build <case>` marks the case as waiting for the next build.
