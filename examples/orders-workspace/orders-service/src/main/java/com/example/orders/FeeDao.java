package com.example.orders;

@Repository
@RequiredArgsConstructor
public class FeeDao {
    private static final String SELECT_TIER = "SELECT a.TIER FROM ACCOUNT a WHERE a.ID = ?";

    private final JdbcTemplate jdbcTemplate;

    public BigDecimal calculateFee(Long accountId, BigDecimal price) {
        String tier = jdbcTemplate.queryForObject(SELECT_TIER, String.class, accountId);
        return new SimpleJdbcCall(jdbcTemplate)
                .withCatalogName("PKG_FEE")
                .withFunctionName("CALC_FEE")
                .executeFunction(BigDecimal.class, tier, price);
    }
}
