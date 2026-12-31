package com.example.automation;

import net.serenitybdd.screenplay.Actor;
import net.serenitybdd.screenplay.Performable;
import net.serenitybdd.screenplay.rest.interactions.Post;

public class CreateOrder implements Performable {
  public static CreateOrder withDefaults() {
    return new CreateOrder();
  }

  @Override
  public <T extends Actor> void performAs(T actor) {
    actor.attemptsTo(Post.to(Endpoints.CREATE.path()));
  }
}
