package @package@;

import io.restassured.response.Response;
import org.junit.BeforeClass;
import org.junit.Test;

/** {{method}} {{path}}. Written by testferry from {{suite}}.json. Change the case file, not this class. */
public class {{testClass}} extends ComponentTest {

    @BeforeClass
    public static void loadData() throws Exception {
        load("component/{{suite}}.csv");
    }
{{#cases}}

    /** {{caseId}} */
    @Test
    public void {{caseName}}() {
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
