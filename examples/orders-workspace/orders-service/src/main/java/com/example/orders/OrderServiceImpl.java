package com.example.orders;

@Service
@RequiredArgsConstructor
public class OrderServiceImpl implements OrderService {
    private static final BigDecimal LIMIT = new BigDecimal("1000000");

    private final OrderRepository orderRepository;
    private final PriceClient priceClient;
    private final FeeDao feeDao;
    private final AuditMapper auditMapper;
    private final StringRedisTemplate redisTemplate;
    private final KafkaTemplate<String, String> kafkaTemplate;

    @Value("${topics.order-created}")
    private String orderCreatedTopic;

    @Override
    @Transactional
    public OrderDto create(OrderRequest request, String user) {
        PriceDto price = priceClient.getPrice(request.getSymbol());
        if (price.price().multiply(BigDecimal.valueOf(request.getQuantity())).compareTo(LIMIT) > 0) {
            throw new LimitExceededException();
        }
        BigDecimal fee = feeDao.calculateFee(request.getAccountId(), price.price());
        Order order = orderRepository.save(toEntity(request, fee));
        auditMapper.insertAudit(order.getId(), user);
        redisTemplate.opsForValue().set("order:" + order.getId(), order.getStatus());
        kafkaTemplate.send(orderCreatedTopic, String.valueOf(order.getId()));
        return toDto(order);
    }

    @Override
    @Cacheable(value = "orders", key = "#id")
    public OrderDto find(Long id) {
        return orderRepository.findById(id).map(this::toDto).orElseThrow(OrderNotFoundException::new);
    }

    @Override
    @CacheEvict(value = "orders", key = "#id")
    public void cancel(Long id) {
        orderRepository.cancelOrder(id);
    }

    private Order toEntity(OrderRequest request, BigDecimal fee) {
        return new Order(request.getAccountId(), request.getSymbol(), request.getQuantity(), fee);
    }

    private OrderDto toDto(Order order) {
        return new OrderDto(order.getId(), order.getStatus(), order.getFee());
    }
}
