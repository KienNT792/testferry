package com.example.automation;

public class Settings {
  public static String get(String key) {
    return System.getProperty(key);
  }
}
