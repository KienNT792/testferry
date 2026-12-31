package com.example.core;

import io.restassured.response.Response;
import net.serenitybdd.rest.SerenityRest;
import net.serenitybdd.screenplay.Actor;
import net.serenitybdd.screenplay.Question;

/** Sends a GET request. The address comes from the question itself. */
public abstract class BaseQst implements Question<Response> {
  protected abstract String url();

  @Override
  public Response answeredBy(Actor actor) {
    return SerenityRest.given().get(url());
  }
}
