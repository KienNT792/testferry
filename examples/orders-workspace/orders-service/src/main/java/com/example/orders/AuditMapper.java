package com.example.orders;

@Mapper
public interface AuditMapper {
    int insertAudit(Long orderId, String user);
}
