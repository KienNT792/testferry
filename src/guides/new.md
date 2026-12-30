# Test a new endpoint

There is no old test, so the cases come from the specification and the code.

1. Find the ticket or specification. If you cannot, ask the user for it. The code alone shows what the service does, not what it should do.
2. Write one case for the normal result, one for each acceptance criterion and one for each invalid entry under "Test conditions" that a client can cause.
3. List the ids that a case checks in its "covers". One case can cover several valid conditions, but only one invalid condition: otherwise the first error hides the others.
4. Every condition needs a case or a reason. Write the reason into "skipped", for example "EP:symbol:missing": "same rule as accountId, unit test AbcTest". `build` warns about the rest.
5. For a call to another service add one case in which it fails, if the code handles that.
6. Set expected.from to "spec <ticket and criterion>". Take a value from a response only if the specification says nothing. Then use "observed".
7. If the code contradicts the specification, keep the value of the specification and report it. The failing test is the result.
