package io.restassured.response;
public interface Response { int statusCode(); String path(String p); ValidatableResponse then(); }
