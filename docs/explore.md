# The whole API

```sh
node testferry/bin/testferry.js explore
```

`explore` answers two questions: which endpoints does the service have, and can the list be trusted? It writes
`apis.md` to the project folder:

| Part                                      | Content                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| Endpoints                                 | method, path, handler, file, request, response, old tests, case and state    |
| Places that may hide an endpoint          | code that testferry recognises as part of an API, but cannot read completely |
| Paths in old tests that match no endpoint | belong to another service, or were removed, or are missing in the list       |
| Message listeners                         | listed only, testferry writes no tests for them                              |

`plan` shows the same endpoints in the order of work. `changes` compares them with the last known state.

## What testferry reads

Spring controllers with all mapping annotations, several paths and methods, constants, settings such as `${api.path}`,
inherited methods, interfaces, and own annotations that carry `@RestController`. It also reads OpenAPI files that lie in
the service.

It reports these as open places and does not guess:

- a path that is built from something outside of the source
- a controller with a generated interface, when no OpenAPI file describes it
- mapped methods in a class that is not known as a controller
- `RouterFunction` and JAX-RS
- the same path in two places, for example two applications in one repository
- an operation in an OpenAPI file without code

## Close an open place

`next` stops new work until every place has an answer.

**It is an endpoint.** Add it to `config.json`. The handler is the method that does the work:

```json
{ "extraEndpoints": [{ "method": "GET", "path": "/api/v1/export", "handler": "ExportHandler#export" }] }
```

**It needs no test, or it is no endpoint.** A person adds it to `approvals.json` with a reason. The key is the text of
the place or of the endpoint:

```json
{ "ignored": { "GET /internal/ping": "only for monitoring" } }
```

The report lists everything that is left out.

## Compare with the running service

Code can hide things that only the running service knows. If the service has an OpenAPI page, save it and compare:

```sh
curl http://localhost:8080/v3/api-docs -o api-docs.json
node testferry/bin/testferry.js explore --openapi api-docs.json
```

This is the strongest check. testferry remembers the file in `config.json`. Save it again after the API changes, and
keep it out of public repositories.

## What the list cannot prove

An endpoint from a library, from generated code without an OpenAPI file and without a class in the source, or
from Spring Data REST leaves no trace that testferry can see. Only the comparison with the running service finds it.
