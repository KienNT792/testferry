'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Java, annotation, attribute, settings } = require('../../src/java');
const { endpoints } = require('../../src/api');
const { testPaths } = require('../../src/pairs');
const { trace } = require('../../src/trace');
const { shape, members, errors, unfinished } = require('../../src/shape');
const { javaFolder } = require('../support/workspace');

const load = (t, files) => new Java(javaFolder(t, files));

test('[REQ-02] reads annotation arguments with brackets inside strings', () => {
  const text = '@RequestMapping(value = {"/{id}/a(b)", "/x"}, method = RequestMethod.PUT) void f()';
  const args = annotation(text, 'RequestMapping');
  assert.equal(attribute(args, ['value', 'path']).includes('/{id}/a(b)'), true);
  assert.equal(annotation(text, 'Nothing'), null);
  assert.equal(annotation('@Valid X x', 'Valid'), '');
});

test('[REQ-02] finds endpoints from constants, interfaces and old style mappings', (t) => {
  const java = load(t, {
    'Paths.java': 'class Paths { static final String ROOT = "/api"; static final String A = ROOT + "/a"; }',
    'Api.java': 'interface Api { @GetMapping("/from-interface") String get(); }',
    'AController.java': `@RestController @RequestMapping(Paths.A) class AController implements Api {
      public String get() { return ""; }
      @RequestMapping(value = "/{id}", method = RequestMethod.DELETE) void remove(@PathVariable Long id) { }
      @PostMapping(consumes = {"application/json"}) void add() { }
      void helper() { }
    }`,
  });
  assert.deepEqual(
    endpoints(java).map((e) => `${e.verb} ${e.path}`),
    ['GET /api/a/from-interface', 'DELETE /api/a/{id}', 'POST /api/a'],
  );
});

test('[REQ-02] follows calls through inheritance and finds REST, message and SQL use', (t) => {
  const java = load(t, {
    'C.java': '@RestController class C { private S s; @GetMapping("/c") void c() { s.go(); } }',
    'S.java': 'interface S { void go(); }',
    'Base.java':
      'abstract class Base { protected JdbcTemplate jdbc; void load() { jdbc.query("SELECT 1 FROM T_BASE", x); } }',
    'SImpl.java': `class SImpl extends Base implements S {
      private RestTemplate restTemplate; private RabbitTemplate rabbitTemplate;
      @CachePut("c") public void go() {
        load();
        restTemplate.postForObject("http://other/x", body, String.class);
        rabbitTemplate.convertAndSend("ex", "key", body);
        jdbc.call("{ call PKG.RUN(?) }");
      }
    }`,
  });
  const r = trace(java, endpoints(java)[0].method);
  assert.deepEqual(r.tables, ['T_BASE']);
  assert.deepEqual(r.routines, ['PKG.RUN']);
  assert.deepEqual(
    r.downstream.map((d) => d.method),
    ['POST'],
  );
  assert.deepEqual(r.messaging, ['RabbitMQ ex / key, sent in SImpl#go']);
  assert.deepEqual(r.cache, ['@CachePut("c")']);
});

test('[REQ-02] keeps class annotations that contain braces', (t) => {
  const java = load(t, {
    'X.java':
      'import a.b;\n@RestController\n@RequestMapping(value = "/x", produces = {"a", "b"})\nclass XController { @GetMapping("/y") void y() { } }',
  });
  assert.deepEqual(
    endpoints(java).map((e) => e.path),
    ['/x/y'],
  );
});

test('[REQ-02] is not confused by Java names that JavaScript objects have too', (t) => {
  const dir = javaFolder(t, {
    'C.java': `@RestController class C {
      private RestTemplate restTemplate; private JdbcTemplate jdbc; private Helper constructor;
      @GetMapping("/c") String c() {
        jdbc.query(toString(), x); constructor.valueOf(1); hasOwnProperty(a);
        return restTemplate.getForObject(toString(), String.class); }
    }`,
    'T.java':
      'class T { @Test void a() { given().body(toString()).post("/c/" + valueOf(id)); assertEquals(toString(), valueOf(1)); } }',
  });
  const java = new Java(dir);
  assert.deepEqual(trace(java, endpoints(java)[0].method).tables, []);
  assert.ok(testPaths(dir).includes('/c/{x}{x}'));
  assert.equal(java.str('toString() + "/a"', java.byName.get('T'), 0, '?'), '?/a');
});

test('[REQ-02] stops at classes that extend a class with the same name', (t) => {
  const java = load(t, {
    'C.java':
      '@RestController class C extends base.C { private S s; @GetMapping("/c") Dto c() { s.go(); missing(); return null; } }',
    'S.java': 'class S extends other.S { }',
    'A.java': 'class A extends B { } class B extends A { }',
    'Dto.java': 'class Dto extends old.Dto { private String name; }',
  });
  trace(java, endpoints(java)[0].method);
  assert.deepEqual(java.method('A', 'x'), []);
  assert.deepEqual(
    members(java, java.byName.get('Dto')).map((m) => m.name),
    ['name'],
  );
});

test('[REQ-02] reads settings from properties and YAML', () => {
  assert.deepEqual(settings('# c\na.b = 1\nc: x y\n', true), [
    ['a.b', '1'],
    ['c', 'x y'],
  ]);
  const yaml =
    'server:\n  servlet:\n    context-path: "/ctx" # note\n  port: 80\nlist:\n  - a\napi:\n  path: /v1\n';
  assert.deepEqual(settings(yaml), [
    ['server.servlet.context-path', '/ctx'],
    ['server.port', '80'],
    ['api.path', '/v1'],
  ]);
});

test('[REQ-04] builds the JSON shape of nested, generic and recursive types', (t) => {
  const java = load(t, {
    'Base.java': 'class Base { @NotNull private Long account; }',
    'Req.java': `class Req extends Base {
      private static final long X = 1L;
      @JsonProperty("order_side") private Side side;
      private List<Line> lines = new ArrayList<>();
      private Map<String, Object> extra;
      public Side getSide() { return side; }
      private Line last;
    }`,
    'Line.java': 'class Line { private BigDecimal price; private Line parent; }',
    'Side.java': 'enum Side { BUY("B"), SELL("S"); private final String c; Side(String c) { this.c = c; } }',
    'Page.java': 'class Page<T> { private int total; private T data; }',
  });
  assert.deepEqual(
    members(java, java.byName.get('Req')).map((m) => m.name),
    ['account', 'side', 'lines', 'extra', 'last'],
  );
  const notes = new Map();
  const line = { price: '?', parent: '?' };
  assert.deepEqual(shape(java, 'Page<List<Req>>', {}, [], notes), {
    total: '?',
    data: [{ account: '?', order_side: '?', lines: [line], extra: '?', last: line }],
  });
  assert.match(notes.get('Side'), /one of BUY, SELL/);
});

test('[REQ-04] finds the status of thrown exceptions and unfinished code', (t) => {
  const java = load(t, {
    'S.java': `class S {
      void a(int n) { if (n > 1000) { throw new LimitException(); } find().orElseThrow(NotFound::new); }
      void b() { throw new UnsupportedOperationException(); }
      void c() { /* TODO: call the bank */ }
    }`,
    'LimitException.java': 'class LimitException extends RuntimeException { }',
    'Biz.java': 'class Biz extends RuntimeException { }',
    'NotFound.java': 'class NotFound extends Biz { }',
    'Handler.java': `@RestControllerAdvice class Handler {
      @ExceptionHandler({Biz.class}) ResponseEntity<?> biz(Biz e) { return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).build(); }
      @ExceptionHandler @ResponseStatus(HttpStatus.CONFLICT) void limit(LimitException e) { }
    }`,
  });
  const [a, b] = java.byName.get('S').methods;
  const found = errors(java, [a]);
  assert.deepEqual(
    found.map((e) => [e.name, e.status.split(' ')[0]]),
    [
      ['LimitException', 'CONFLICT'],
      ['NotFound', 'UNPROCESSABLE_ENTITY'],
    ],
  );
  assert.match(found[0].when, /n > 1000/);
  assert.equal(unfinished([a]).length, 0);
  assert.equal(unfinished([b]).length, 1);
});
