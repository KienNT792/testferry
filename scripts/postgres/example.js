'use strict';
// Turns a copy of the orders example into a service that uses PostgreSQL. For the tests and the CI.
const fs = require('fs');
const path = require('path');

const SCHEMA = path.join(__dirname, 'schema.sql');
function toPostgres(ws) {
  const edit = (file, ...changes) => {
    const f = path.join(ws, file);
    const old = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    const text = changes.reduce((t, [from, to]) => {
      const next = t.replace(from, () => to);
      if (next === t) throw new Error(`${file} does not contain ${from}`);
      return next;
    }, old);
    fs.writeFileSync(f, text);
  };
  const java = 'orders-service/src/main/java/com/example/orders';
  edit('orders-service/src/main/resources/application.yml', [
    '${DB_URL}',
    '${DB_URL:jdbc:postgresql://localhost:5432/orders?ssl=true&currentSchema=shop}',
  ]);
  edit('orders-service/src/main/resources/mapper/AuditMapper.xml', [
    'SEQ_AUDIT.NEXTVAL',
    "nextval('seq_audit')",
  ]);
  edit(`${java}/FeeDao.java`, [
    /return new SimpleJdbcCall[\s\S]*?;/,
    'return jdbcTemplate.queryForObject("SELECT calc_fee(?, ?)", BigDecimal.class, tier, price);',
  ]);
  edit('orders-component-test/pom.xml', [
    / *<dependency>\s*<groupId>com\.oracle[\s\S]*?<\/dependency>\n/,
    '',
  ]);
  fs.rmSync(path.join(ws, 'orders-db'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'orders-db'));
  fs.copyFileSync(SCHEMA, path.join(ws, 'orders-db/V1__orders.sql'));
  const init = path.join(ws, 'orders-component-test/docker/init.sql');
  if (fs.existsSync(init)) fs.copyFileSync(SCHEMA, init);
}
module.exports = { toPostgres };
