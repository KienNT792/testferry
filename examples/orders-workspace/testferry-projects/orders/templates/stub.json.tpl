{
  "name": "{{suite}} {{caseId}}",
  "request": { "method": {{json stub.method}}, "urlPath": {{json stub.path}} },
  "response": {
    "status": {{stub.status}},
    "headers": { "Content-Type": "application/json" },
    "jsonBody": {{json stub.body}}
  }
}
