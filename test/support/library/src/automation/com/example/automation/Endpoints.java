package com.example.automation;

/** Every address of the service. A test that uses one of them must not match all of them. */
public enum Endpoints {
  ORDER("/api/v1/orders/%s"),
  CREATE("/api/v1/orders"),
  UNRELATED("/api/v1/customers");

  private final String path;

  Endpoints(String path) {
    this.path = path;
  }

  public String path() {
    return path;
  }
}
