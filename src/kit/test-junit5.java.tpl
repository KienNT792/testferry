package @package@;

import io.restassured.response.Response;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** {{method}} {{path}}. Written by testferry from {{suite}}.json. Change the case file, not this class. */
class {{testClass}} extends ComponentTest {

    @BeforeAll
    static void loadData() throws Exception {
        load("component/{{suite}}.csv");
    }
{{#cases}}

    @Test
    @DisplayName("{{java caseId}} {{java caseName}}")
    void {{caseName}}() {
        Response response = request()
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
