case_id,sql_1,sql_2
{{#cleanupPairs}}
cleanup,{{csv 0}},{{csv 1}}
{{/cleanupPairs}}
{{#sharedDmlPairs}}
shared,{{csv 0}},{{csv 1}}
{{/sharedDmlPairs}}
{{#cases}}
{{#dmlPairs}}
{{csv caseId}},{{csv 0}},{{csv 1}}
{{/dmlPairs}}
{{/cases}}
