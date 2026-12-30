package com.example.orders;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.restassured.RestAssured;
import io.restassured.response.Response;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVRecord;
import org.junit.jupiter.api.BeforeAll;

/** The hand-written part that all generated tests share. testferry never changes it. */
abstract class ComponentTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @BeforeAll
    static void useLocalService() {
        RestAssured.baseURI = env("SERVICE_URL", "http://localhost:8080");
    }

    /** Runs the statements of a data file in the local database. */
    static void load(String file) throws IOException, SQLException {
        CSVFormat format = CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).build();
        try (InputStream in = ComponentTest.class.getResourceAsStream("/" + file);
                Reader reader = new InputStreamReader(in, StandardCharsets.UTF_8);
                Connection db = DriverManager.getConnection(
                        env("DB_URL", "jdbc:oracle:thin:@localhost:1521/XEPDB1"), env("DB_USER", "app"), env("DB_PASSWORD", "app"));
                Statement statement = db.createStatement()) {
            for (CSVRecord row : format.parse(reader)) {
                for (String column : new String[] {"sql_1", "sql_2"}) {
                    if (!row.get(column).isBlank()) {
                        statement.execute(row.get(column));
                    }
                }
            }
        }
    }

    /** The response must contain every expected field. "#notNull" accepts each value except null. */
    static void verify(Response response, int code, String expected) throws IOException {
        assertEquals(code, response.statusCode(), response.asString());
        if (!expected.isEmpty()) {
            contains(JSON.readTree(expected), JSON.readTree(response.asString()), "$");
        }
    }

    private static void contains(JsonNode expected, JsonNode actual, String path) {
        if (expected.isTextual() && "#notNull".equals(expected.asText())) {
            assertFalse(actual.isNull() || actual.isMissingNode(), path + " must not be null");
        } else if (expected.isObject()) {
            expected.fieldNames().forEachRemaining(name -> contains(expected.get(name), actual.path(name), path + "." + name));
        } else if (expected.isArray()) {
            assertEquals(expected.size(), actual.size(), path + " has another size");
            for (int i = 0; i < expected.size(); i++) {
                contains(expected.get(i), actual.get(i), path + "[" + i + "]");
            }
        } else if (expected.isNumber() && actual.isNumber()) {
            assertEquals(0, expected.decimalValue().compareTo(actual.decimalValue()), path + " is " + actual);
        } else {
            assertEquals(expected, actual, path);
        }
    }

    private static String env(String name, String fallback) {
        return System.getenv().getOrDefault(name, fallback);
    }
}
