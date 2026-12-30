package com.example.orders;

@Component
public class PriceListener {
    @KafkaListener(topics = "price-changed")
    public void onPriceChanged(String message) {
    }
}
