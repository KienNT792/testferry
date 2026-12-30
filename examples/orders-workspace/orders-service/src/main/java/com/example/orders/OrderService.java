package com.example.orders;

public interface OrderService {
    OrderDto create(OrderRequest request, String user);

    OrderDto find(Long id);

    void cancel(Long id);
}
