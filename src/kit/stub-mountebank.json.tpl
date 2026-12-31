{
  "_links": { "case": "{{suite}} {{caseId}} {{caseName}}" },
  "predicates": [
    { "equals": { "method": {{json stub.method}}, "path": {{json stub.urlPath}} } }
{{#stub.query}}
    , { "equals": { "query": {{json stub.query}} } }
{{/stub.query}}
{{#stub.requestBody}}
    , { "equals": { "body": {{json stub.requestBody}} } }
{{/stub.requestBody}}
  ],
  "responses": [
    {
      "is": {
        "statusCode": {{stub.status}},
        "headers": { "Content-Type": "application/json" },
        "body": {{json stub.body}}
      }
    }
  ]
}
