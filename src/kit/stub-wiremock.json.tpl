{
  "name": "{{suite}} {{caseId}} {{caseName}}",
  "request": {
    "method": {{json stub.method}},
    "urlPath": {{json stub.urlPath}}
{{#stub.queryList}}
    {{#@first}}, "queryParameters": { {{/@first}}{{^@first}}, {{/@first}}{{json name}}: { "equalTo": {{json value}} }{{#@last}} }{{/@last}}
{{/stub.queryList}}
{{#stub.requestBody}}
    , "bodyPatterns": [{ "equalToJson": {{json stub.requestBody}}, "ignoreExtraElements": true }]
{{/stub.requestBody}}
  },
  "response": {
    "status": {{stub.status}},
    "headers": { "Content-Type": "application/json" },
    "jsonBody": {{json stub.body}}
  }
}
