package com.example.orders;

@Entity
@Table(name = "CUSTOMER_ORDER")
public class Order {
    @Id
    private Long id;
    @ManyToOne
    private Account account;
    private String symbol;
    private String status;
    private BigDecimal fee;
}
