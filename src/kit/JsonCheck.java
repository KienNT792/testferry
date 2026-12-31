package @package@;

import io.restassured.path.json.JsonPath;
import io.restassured.path.json.config.JsonPathConfig;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Compares JSON. Every expected field must be there with the same value, further fields are allowed. Lists must have the
 * same length and order. "#notNull" accepts every value except null, "#any" accepts
 * everything, also a missing field.
 */
final class JsonCheck {

    private JsonCheck() {
    }

    static void contains(String expected, String actual) {
        List<String> differences = new ArrayList<>();
        compare(parse(expected), parse(actual), "$", differences);
        if (!differences.isEmpty()) {
            throw new AssertionError("The body differs:\n  " + String.join("\n  ", differences) + "\nactual body: " + actual);
        }
    }

    private static Object parse(String json) {
        JsonPathConfig config = new JsonPathConfig(JsonPathConfig.NumberReturnType.BIG_DECIMAL);
        try {
            return new JsonPath(json).using(config).get("$");
        } catch (RuntimeException e) {
            throw new AssertionError("Not JSON: " + json);
        }
    }

    private static void compare(Object expected, Object actual, String path, List<String> differences) {
        if ("#any".equals(expected)) {
            return;
        }
        if ("#notNull".equals(expected)) {
            if (actual == null) {
                differences.add(path + " must not be null");
            }
        } else if (expected instanceof Map && actual instanceof Map) {
            for (Map.Entry<?, ?> field : ((Map<?, ?>) expected).entrySet()) {
                String at = path + "." + field.getKey();
                if (field.getValue() != null && !"#any".equals(field.getValue()) && !((Map<?, ?>) actual).containsKey(field.getKey())) {
                    differences.add(at + " is missing");
                } else {
                    compare(field.getValue(), ((Map<?, ?>) actual).get(field.getKey()), at, differences);
                }
            }
        } else if (expected instanceof List && actual instanceof List) {
            List<?> want = (List<?>) expected;
            List<?> have = (List<?>) actual;
            if (want.size() != have.size()) {
                differences.add(path + " has " + have.size() + " items instead of " + want.size());
                return;
            }
            for (int i = 0; i < want.size(); i++) {
                compare(want.get(i), have.get(i), path + "[" + i + "]", differences);
            }
        } else if (!same(expected, actual)) {
            differences.add(path + " expected: <" + expected + "> but was: <" + actual + ">");
        }
    }

    private static boolean same(Object expected, Object actual) {
        if (expected instanceof Number && actual instanceof Number) {
            return new BigDecimal(expected.toString()).compareTo(new BigDecimal(actual.toString())) == 0;
        }
        return expected == null ? actual == null : expected.equals(actual);
    }
}
