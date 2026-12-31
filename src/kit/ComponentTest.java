package @package@;

import io.restassured.response.Response;
import io.restassured.specification.RequestSpecification;
@imports@

/**
 * Base of all tests that testferry generates. It talks only to the release of this build: the addresses come from the
 * environment, and the defaults are those of a developer machine.
 */
@annotation@public abstract class ComponentTest {

    /** Runs the statements of a data file: first the cleanup, then the new rows. */
    protected static void load(String file) throws Exception {
        TestData.load(file, env("DB_URL", "jdbc:oracle:thin:@localhost:1521/XEPDB1"), env("DB_USER", "app"), env("DB_PASSWORD", "app"));
    }

    /** A request to the service under test. */
    protected static RequestSpecification request() {
        return @rest@.given().baseUri(env("SERVICE_URL", "http://localhost:8080")).contentType("application/json");
    }

    /**
     * Compares the status and the fields of the expected body. Fields that are not expected are ignored. An empty
     * expected body checks the status only.
     */
    protected static void verify(Response response, int status, String expectedBody) {
        String actual = response.asString();
        if (response.statusCode() != status) {
            throw new AssertionError("expected status: <" + status + "> but was: <" + response.statusCode() + ">, body: " + actual);
        }
        if (!expectedBody.isEmpty()) {
            JsonCheck.contains(expectedBody, actual);
        }
    }

    /** Reads a setting from the environment, then from the system properties (-DSERVICE_URL=...). */
    protected static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value != null && !value.isEmpty() ? value : System.getProperty(name, fallback);
    }
}
