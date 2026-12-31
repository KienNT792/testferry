package com.example.automation;

import io.restassured.response.Response;
import net.serenitybdd.rest.SerenityRest;

public class OrderSteps {
  private Response last;

  public void cancel(long id) {
    last = SerenityRest.given().put(Settings.get("orders.cancel.path"));
  }

  public void orderIsCancelled() {
    last.then().statusCode(204);
  }
}
