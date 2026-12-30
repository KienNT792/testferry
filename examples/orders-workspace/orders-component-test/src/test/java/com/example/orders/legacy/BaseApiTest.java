package com.example.orders.legacy;

import io.restassured.RestAssured;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.BeforeAll;

abstract class BaseApiTest {
    @BeforeAll
    static void useSharedEnvironment() {
        RestAssured.baseURI = System.getenv().getOrDefault("SHARED_URL", "http://localhost:8080");
    }

    static String readFile(String name) {
        try (InputStream in = BaseApiTest.class.getResourceAsStream("/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
