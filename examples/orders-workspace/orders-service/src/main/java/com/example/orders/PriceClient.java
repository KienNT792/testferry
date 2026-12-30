package com.example.orders;

@FeignClient(name = "price-service", path = "/price-api")
public interface PriceClient {
    @GetMapping("/prices/{symbol}")
    PriceDto getPrice(@PathVariable("symbol") String symbol);
}
