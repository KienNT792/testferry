package com.example.automation;

import com.example.core.BaseQst;

public class GetOrderQst extends BaseQst {
  private final long id;

  public GetOrderQst(long id) {
    this.id = id;
  }

  @Override
  protected String url() {
    return "http://localhost:8080" + "/api/v1/orders/" + id;
  }
}
