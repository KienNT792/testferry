package com.example.orders.legacy;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.is;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.restassured.response.Response;
import org.junit.jupiter.api.Test;

/** The old style: it calls a shared environment and checks values that a tester copied by hand. */
public class OrderApiTest extends BaseApiTest {
    private static final String URL = "/api/v1/orders";

    @Test
    public void createOrder() {
        Response response = given()
                .header("X-User", "tester")
                .body(readFile("legacy/create-order.json"))
                .when().post(URL);
        response.then().statusCode(201).body("status", equalTo("PENDING"), "fee", is(1.5f));
        checkAudit(response);
    }

    @Test
    public void createOrderWithoutSymbol() {
        given().header("X-User", "tester").body("{\"accountId\": 1}")
                .when().post(URL)
                .then().statusCode(400);
    }

    @Test
    public void getOrder() {
        Response response = given().get(URL + "/5");
        assertEquals(200, response.getStatusCode());
        assertEquals("PENDING", response.jsonPath().getString("status"));
    }

    private void checkAudit(Response response) {
        assertTrue(response.path("id") != null, "the order needs an id");
    }
}
