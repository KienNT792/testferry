# API of orders

3 endpoints: 1 with a case, 1 with only an old test, 1 without a test, 0 left out.
Sources: code.

| Endpoint | Handler | File | Request | Response | Old tests | Case | State | Note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PUT /api/v1/orders/{orderId}/cancel | OrderController#cancel | orders-service/src/main/java/com/example/orders/OrderController.java:22 |  | void | 0 |  | no test |  |
| POST /api/v1/orders | OrderController#create | orders-service/src/main/java/com/example/orders/OrderController.java:11 | OrderRequest | OrderDto | 2 | OrderCreate | checked |  |
| GET /api/v1/orders/{orderId} | OrderController#get | orders-service/src/main/java/com/example/orders/OrderController.java:16 |  | OrderDto | 1 |  | old test only |  |

## Places that may hide an endpoint

none

## Paths in old tests that match no endpoint

They belong to another service, or the endpoint was removed, or testferry does not see it.

none

## Message listeners

testferry writes no tests for them.

- PriceListener#onPriceChanged
