# Example workspace

Three small, invented repositories and a testferry project.

| Folder                       | Content                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `orders-service`             | the parts of a Spring service that testferry reads. Imports are left out, so it does not compile |
| `orders-db`                  | tables, a package and a procedure                                                                |
| `orders-component-test`      | init schema, an old test, a shared base class, and the generated files                           |
| `orders-component-test/helm` | a Helm chart for the service and its tests. The images are invented, so it cannot be installed   |
| `testferry-projects/orders`  | configuration, templates, a finished case and the report                                         |

`POST /api/v1/orders` is finished. Two endpoints are open, so you can try them:

```sh
node ../../bin/testferry.js next
node ../../bin/testferry.js prep "GET /api/v1/orders/{id}"
node ../../bin/testferry.js prep "PUT /api/v1/orders/{id}/cancel"
```

The second one uses a procedure that is a fake in the init schema. testferry finds that and asks for approval.

`run` calls Maven and needs a local stack, which this example does not have.

The generated files are `stubs/`, `src/test/resources/data/` and `OrderCreateTest.java`. The system tests of testferry
compare their output with them.
