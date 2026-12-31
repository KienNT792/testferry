package com.example.orders.component;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Checks the classes that the kit writes. Used by scripts/kit-check.sh. */
class KitTest {

    @Test
    void readsQuotedValues() throws Exception {
        List<List<String>> rows = TestData.read("kit.csv");
        assertEquals(Arrays.asList(
                Arrays.asList("case_id", "sql_1", "sql_2"),
                Arrays.asList("1", "INSERT INTO A VALUES ('x, \"y\"')", ""),
                Arrays.asList("2", "a\nb", "Phí")), rows);
        assertThrows(java.io.IOException.class, () -> TestData.read("missing.csv"));
    }

    @Test
    void acceptsFurtherFieldsAndEqualNumbers() {
        JsonCheck.contains("{\"a\":1.50,\"b\":[{\"c\":\"#notNull\"}],\"d\":null,\"e\":\"#any\"}",
                "{\"a\":1.5,\"b\":[{\"c\":7,\"x\":1}],\"d\":null,\"z\":true}");
        JsonCheck.contains("[1,2]", "[1.0,2]");
        JsonCheck.contains("{\"big\":12345678901234567890.12}", "{\"big\":12345678901234567890.120}");
    }

    @Test
    void namesEveryDifference() {
        AssertionError e = assertThrows(AssertionError.class, () -> JsonCheck.contains(
                "{\"a\":1,\"b\":[1,2],\"c\":{\"d\":\"x\"},\"e\":\"#notNull\",\"f\":\"#notNull\"}",
                "{\"a\":\"1\",\"b\":[1],\"c\":{\"d\":\"y\"},\"e\":null}"));
        for (String part : new String[] {"$.a expected: <1>", "$.b has 1 items instead of 2", "$.c.d expected: <x> but was: <y>",
                "$.e must not be null", "$.f is missing"}) {
            assertTrue(e.getMessage().contains(part), part + " in " + e.getMessage());
        }
        assertThrows(AssertionError.class, () -> JsonCheck.contains("{}", "<html>"));
    }
}
