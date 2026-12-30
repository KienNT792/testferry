package com.example.orders;

import static io.restassured.RestAssured.given;

import io.restassured.response.Response;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Written by testferry from {{suite}}.json. Change the case file or the template, not this class. */
class {{testClass}} extends ComponentTest {
    @BeforeAll
    static void loadData() throws Exception {
        load("data/{{suite}}.csv");
    }
{{#cases}}

    @Test
    @DisplayName("{{java caseId}} {{java caseName}}")
    void {{caseName}}() throws Exception {
        Response response = given()
                .contentType("application/json")
{{#headerList}}
                .header("{{java header}}", "{{java value}}")
{{/headerList}}
{{#request.body}}
                .body("{{java request.body}}")
{{/request.body}}
                .request("{{method}}", "{{java request.path}}");
        verify(response, {{expected.code}}, "{{java expected.body}}");
    }
{{/cases}}
}
