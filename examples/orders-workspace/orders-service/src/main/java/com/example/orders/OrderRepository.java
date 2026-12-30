package com.example.orders;

public interface OrderRepository extends JpaRepository<Order, Long> {
    @Procedure(procedureName = "PRC_CANCEL_ORDER")
    void cancelOrder(Long id);
}
