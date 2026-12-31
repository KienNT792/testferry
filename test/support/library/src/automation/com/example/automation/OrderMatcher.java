package com.example.automation;

import io.restassured.response.Response;
import org.hamcrest.TypeSafeMatcher;

public class OrderMatcher extends TypeSafeMatcher<Response> {
  private final String status;

  public OrderMatcher(String status) {
    this.status = status;
  }

  @Override
  protected boolean matchesSafely(Response response) {
    return response.statusCode() == 200
        && status.equals(response.path("status"))
        && "ABC".equals(response.path("symbol"));
  }
}
