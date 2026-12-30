package com.example.orders;

import static io.restassured.RestAssured.given;

import io.restassured.response.Response;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Written by testferry from OrderCreate.json. Change the case file or the template, not this class. */
class OrderCreateTest extends ComponentTest {
    @BeforeAll
    static void loadData() throws Exception {
        load("data/OrderCreate.csv");
    }

    @Test
    @DisplayName("100001 createOrder")
    void createOrder() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABC\",\"quantity\":100,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 201, "{\"id\":\"#notNull\",\"status\":\"PENDING\",\"fee\":1.5}");
    }

    @Test
    @DisplayName("100002 createOrderWithoutSymbol")
    void createOrderWithoutSymbol() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100003 createOrderWithSmallestQuantity")
    void createOrderWithSmallestQuantity() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABC\",\"quantity\":1,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 201, "{\"id\":\"#notNull\",\"status\":\"PENDING\",\"fee\":1.5}");
    }

    @Test
    @DisplayName("100004 createOrderWithLargestValues")
    void createOrderWithLargestValues() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABCDEFGHIJ\",\"quantity\":5000,\"order_side\":\"SELL\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 201, "{\"id\":\"#notNull\",\"status\":\"PENDING\",\"fee\":1.5}");
    }

    @Test
    @DisplayName("100005 rejectQuantityZero")
    void rejectQuantityZero() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABC\",\"quantity\":0,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100006 rejectQuantityAboveMaximum")
    void rejectQuantityAboveMaximum() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABC\",\"quantity\":5001,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100007 rejectSymbolOfSpaces")
    void rejectSymbolOfSpaces() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"   \",\"quantity\":100,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100008 rejectSymbolTooLong")
    void rejectSymbolTooLong() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABCDEFGHIJK\",\"quantity\":100,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100009 rejectUnknownSide")
    void rejectUnknownSide() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"ABC\",\"quantity\":100,\"order_side\":\"HOLD\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100010 rejectMissingUser")
    void rejectMissingUser() throws Exception {
        Response response = given()
                .contentType("application/json")
                .body("{\"accountId\":1,\"symbol\":\"ABC\",\"quantity\":100,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 400, "");
    }

    @Test
    @DisplayName("100011 rejectAmountAboveLimit")
    void rejectAmountAboveLimit() throws Exception {
        Response response = given()
                .contentType("application/json")
                .header("X-User", "tester")
                .body("{\"accountId\":1,\"symbol\":\"BIG\",\"quantity\":5000,\"order_side\":\"BUY\"}")
                .request("POST", "/api/v1/orders");
        verify(response, 422, "{\"code\":\"LIMIT\"}");
    }
}
