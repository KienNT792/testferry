package com.example.orders;

@Data
public class OrderRequest {
    @NotNull
    private Long accountId;
    @NotBlank
    @Size(max = 10)
    private String symbol;
    @Min(1)
    @Max(5000)
    private int quantity;
    @JsonProperty("order_side")
    private Side side;
}
