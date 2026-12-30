# Check the list of the API

`explore` writes `apis.md`: all endpoints with their tests, and places that may hide an endpoint. Each of these places needs an answer. Open only the file and line that the list names.

- It is an endpoint: add it to "extraEndpoints" in config.json, for example {"method": "GET", "path": "/orders/export", "handler": "ExportHandler#export"}. The handler is the method that does the work.
- The path has a part {?}: find the value in the settings of the service, then add the endpoint in the same way.
- The interface is generated from an OpenAPI file: find this file and run `explore --openapi <file>`. If the service runs locally, save its /v3/api-docs into a file and use that.
- Two methods have the same path: when the repository holds several applications, tell the user that each one needs its own pair with the folder of its module. When both belong to one application, the cases of the first one can cover the second one too: ask the user.
- It is no endpoint of this service, or it needs no test: tell the user the place and your reason. Only the user adds it to "ignored" in approvals.json, for example {"ignored": {"GET /internal/ping": "only for monitoring"}}. The key is the text of the place or the endpoint.

"Paths in old tests that match no endpoint" are a hint. If a path clearly belongs to this service, look for the code that serves it.

Run `explore` again until nothing is open. Never leave a place out without telling the user.
