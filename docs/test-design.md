# Test design

testferry derives test conditions from the code and tracks which case covers them. It uses techniques and terms of the
ISTQB Certified Tester Foundation Level syllabus, version 4.0.1.

This is a description of the method, not a certification. ISTQB certifies people, not tools or test suites.

## Techniques

| Prefix | Technique                         | Taken from                                                                              |
| ------ | --------------------------------- | --------------------------------------------------------------------------------------- |
| `EP`   | equivalence partitioning          | required fields, patterns, enum values, path variables, required headers and parameters |
| `BVA`  | boundary value analysis, 2 values | `@Min`, `@Max`, `@DecimalMin`, `@DecimalMax`, `@Size`, `@Positive`, `@PositiveOrZero`   |
| `BR`   | branch testing                    | exceptions that the code throws, with the HTTP status of the exception handler          |
| `EG`   | error guessing                    | a called service fails or times out                                                     |

Decision tables and state transitions need knowledge that the code does not show. Write such cases by hand and name
the rule in `expected.from`.

## Conditions and coverage

The work packet lists the conditions:

```text
- BVA:quantity:5000 (valid)
- BVA:quantity:5001 (invalid)
- BR:OrderServiceImpl#create:LimitExceededException (invalid, UNPROCESSABLE_ENTITY (ErrorHandler#limit))
```

A case names what it checks:

```json
{ "id": "100006", "name": "rejectQuantityAboveMaximum", "covers": ["BVA:quantity:5001"] }
```

- One case may cover several valid conditions.
- One case should cover only one invalid condition. Otherwise the first error hides the others.
- A condition without a case needs a reason in `skipped`.

`build` warns about conditions with neither, except when every case replaces an old test. Then the goal is the same
coverage as before, and `report` still shows the gaps.

testferry records which conditions a case claims to cover. It does not prove that the request really does so.

## Test basis

| `expected.from`               | Meaning                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `old test`                    | the assertions of the old test. testferry checks that none is missing               |
| `spec <ticket and criterion>` | the specification. Use this for new endpoints                                       |
| `observed`                    | the running service. This only proves that nothing changes, so a person approves it |

When the code contradicts the specification, keep the value of the specification. The failing test is the result.

## Test level

Teams call these tests component tests. In ISTQB terms, component testing means testing a unit in isolation. A test
that calls one running service over HTTP, with a real database and simulated neighbours, is closer to system testing
of a single service. The names in this project follow the common usage of the teams.

## Report

`report` writes `report.md` with the parts of a test completion report:

- coverage of endpoints and test conditions
- traceability from endpoint to case, test basis, conditions and result
- residual risks: observed values, dropped assertions, fake routines, uncovered and skipped conditions
- endpoints without cases

See the [report of the example](../examples/orders-workspace/testferry-projects/orders/report.md).
