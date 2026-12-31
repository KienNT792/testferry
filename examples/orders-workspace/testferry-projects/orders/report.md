# Test report: orders

## Summary

| Measure | Value |
| --- | --- |
| Endpoints with cases | 1 of 3 (33%) |
| Endpoints left out with a reason | 0 |
| Places that may hide an endpoint | 0 |
| Cases passed | 0 of 11 |
| Cases failed | 0 |
| Cases blocked by the environment | 0 |
| Cases not run | 11 |
| Test conditions covered | 13 of 16 (81%) |
| Test conditions left out with a reason | 3 |

## Traceability

| Endpoint | Case | Name | Test basis | Conditions | Result |
| --- | --- | --- | --- | --- | --- |
| POST /api/v1/orders | 100001 | createOrder | old test OrderApiTest#createOrder | EP:order_side:BUY | NOT RUN |
| POST /api/v1/orders | 100002 | createOrderWithoutSymbol | old test OrderApiTest#createOrderWithoutSymbol | EP:symbol:missing | NOT RUN |
| POST /api/v1/orders | 100003 | createOrderWithSmallestQuantity | spec ORD-12 criterion 1 | BVA:quantity:1 | NOT RUN |
| POST /api/v1/orders | 100004 | createOrderWithLargestValues | spec ORD-12 criterion 1 | BVA:quantity:5000, BVA:symbol:10 characters, EP:order_side:SELL | NOT RUN |
| POST /api/v1/orders | 100005 | rejectQuantityZero | spec ORD-12 criterion 2 | BVA:quantity:0 | NOT RUN |
| POST /api/v1/orders | 100006 | rejectQuantityAboveMaximum | spec ORD-12 criterion 2 | BVA:quantity:5001 | NOT RUN |
| POST /api/v1/orders | 100007 | rejectSymbolOfSpaces | spec ORD-12 criterion 2 | EP:symbol:only spaces | NOT RUN |
| POST /api/v1/orders | 100008 | rejectSymbolTooLong | spec ORD-12 criterion 2 | BVA:symbol:11 characters | NOT RUN |
| POST /api/v1/orders | 100009 | rejectUnknownSide | spec ORD-12 criterion 2 | EP:order_side:unknown value | NOT RUN |
| POST /api/v1/orders | 100010 | rejectMissingUser | spec ORD-12 criterion 2 | EP:X-User:missing | NOT RUN |
| POST /api/v1/orders | 100011 | rejectAmountAboveLimit | spec ORD-12 criterion 3 | BR:OrderServiceImpl#create:LimitExceededException | NOT RUN |

## Residual risks

- OrderCreate, messages: The order-created message is not checked. The topic exists in the local Kafka.
- OrderCreate: EP:accountId:missing is left out: same rule as symbol, checked there
- OrderCreate: EP:body:not valid JSON is left out: checked once for the whole service
- OrderCreate: EG:PriceClient#getPrice:the called service fails or times out is left out: the specification does not say what should happen, question asked in ORD-31

## Endpoints without cases

- GET /api/v1/orders/{orderId}
- PUT /api/v1/orders/{orderId}/cancel
