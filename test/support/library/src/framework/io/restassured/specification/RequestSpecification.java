package io.restassured.specification;
public interface RequestSpecification { io.restassured.response.Response get(String path); io.restassured.response.Response put(String path); }
