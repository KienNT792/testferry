'use strict';
const fs = require('fs');
const path = require('path');
const { PLACEHOLDER, posix, read, isFile, fail, write, walk } = require('./util');
const { WS, CMD } = require('./paths');
const { json, hash } = require('./project');
const { trace } = require('./trace');
const { repeat, terminal } = require('./pair');
const { otherDatabases } = require('./datasources');
const { dialectOf } = require('./dialect');
const { missingClasses } = require('./templates');
const { folderTree, openTree, inspectTree, protectedBranch } = require('./reference');

// Sets up a component test repository that has no Helm chart and no pipeline yet. A reference, for example a pull
// request that is not merged, only tells which parts are needed and where to look up a value. testferry copies
// nothing from it: the files come from src/stack-files, and a person enters the values.

const FILES = path.join(__dirname, 'stack-files');
const SCRIPTS = [
  'env.sh',
  'build-image.sh',
  'install.sh',
  'test.sh',
  'uninstall.sh',
  'wait.sh',
  'run-tests.sh',
];
const TOOLS = ['mountebank', 'wiremock'];
// The port of the database depends on its kind, see waitPort.
const WAIT = { database: '', redis: '6379', kafka: '9092', rabbitmq: '5672' };
const main = (s) => dialectOf(s.dbKind);
const waitPort = (s, part) => (part === 'database' ? main(s).port : WAIT[part]);
const open = (v) => v === PLACEHOLDER;
const dns = (v) =>
  v
    .toLowerCase()
    .replace(/[^a-z\d]+/g, '-')
    .replace(/^[-\d]+|-+$/g, '')
    .slice(0, 24)
    .replace(/-$/, '') || 'tests';

const RULES = {
  image: [/^[\w][\w.\-/:@]*$/, 'is not the name of an image'],
  port: [/^([1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d\d|655[0-2]\d|6553[0-5])$/, 'is not a port'],
  name: [/^[a-z\d]([a-z\d.-]*[a-z\d])?$/, 'is not a Kubernetes name: use a-z, 0-9 and "-"'],
  path: [/^\/[\w./{}$-]*$/, 'must start with "/"'],
  folder: [/^(?!\/|.*\.\.)[\w./-]+$/, 'is not a folder below the test repository'],
  word: [/^[\w.$#-]+$/, 'has characters that are not allowed here'],
  label: [/^[\w .:&|!()-]+$/, 'is not a label'],
  text: [/^[^\r\n]+$/, 'must be one line'],
};
const env = (name) => `{${name}}`;

// Every value that only a person knows. "part" says when it is asked, "at" which place of the reference helps.
const FIELDS = [
  ['cluster.namespace', 'Kubernetes namespace for the releases', 'name', { at: 'install' }],
  [
    'cluster.eksName',
    'Name of the EKS cluster',
    'word',
    { optional: 'the agent is connected already', at: 'install' },
  ],
  [
    'cluster.eksRegion',
    'AWS region of the cluster',
    'word',
    { optional: 'the agent is connected already', at: 'install' },
  ],
  ['cluster.pullSecret', 'Secret for pulling images', 'name', { optional: 'none is needed', at: 'chart' }],
  [
    'cluster.serviceAccount',
    'Service account of the pods',
    'name',
    { optional: 'the default one', at: 'chart' },
  ],
  ['service.port', 'HTTP port of the service', 'port', { suggest: (pr) => servicePort(pr) }],
  [
    'service.health',
    'Path that answers 200 when the service is ready',
    'path',
    { suggest: (pr) => health(pr) },
  ],
  ['database.image', (s) => main(s).ask.image, 'image', { part: 'database' }],
  ['database.service', (s) => main(s).ask.service, 'word', { part: 'database' }],
  ['database.user', 'User that owns the tables in the temporary database', 'word', { part: 'database' }],
  [
    'database.password',
    'Password of this temporary database. Never one of a shared environment',
    'word',
    { part: 'database' },
  ],
  [
    'database.initFolder',
    (s) => main(s).ask.initFolder,
    'path',
    { part: 'database', optional: 'the image already has the schema' },
  ],
  ['stubs.image', 'Image of the stub server', 'image', { part: 'stubs' }],
  [
    'stubs.ports',
    'Ports of the stubs, separated by commas',
    'ports',
    { part: 'stubs', suggest: (pr, s) => (s.parts.stubs === 'wiremock' ? '8080' : '') },
  ],
  [
    'stubs.files',
    'Folder with the stub files',
    'folder',
    {
      part: 'stubs',
      optional: 'the tests send the stubs to the stub server themselves',
      suggest: (pr) => stubFolder(pr),
    },
  ],
  ['redis.image', 'Redis image, for example redis:7-alpine', 'image', { part: 'redis' }],
  ['kafka.image', 'Kafka image, for example apache/kafka:3.9.0', 'image', { part: 'kafka' }],
  ['rabbitmq.image', 'RabbitMQ image, for example rabbitmq:3-alpine', 'image', { part: 'rabbitmq' }],
  [
    'tests.repository',
    'Name of the image of the tests in your registry, without a tag',
    'image',
    { at: 'dockerfile' },
  ],
  [
    'tests.baseImage',
    'Image with the JDK and Maven or Gradle of this repository',
    'image',
    { at: 'dockerfile' },
  ],
  [
    'tests.command',
    'Command that runs the converted tests, without the old ones',
    'text',
    { at: 'dockerfile', suggest: (pr) => testCommand(pr) },
  ],
  [
    'jenkins.agent',
    'Label of the Jenkins agent with docker, helm and kubectl, or "any"',
    'label',
    { part: 'jenkins' },
  ],
].map(([key, ask, rule, more]) => ({ key, ask, rule, ...more }));

const get = (s, key) => {
  const [a, ...b] = key.split('.');
  return b.length ? (s[a] || {})[b.join('.')] : s[a];
};
const set = (s, key, value) => {
  const [a, ...b] = key.split('.');
  s[a] = s[a] || {};
  s[a][b.join('.')] = value;
};

// What the service itself says.
const plain = (v) => (/^\$\{[^:}]+:([^}]*)\}$/.exec(v || '') || [null, v || ''])[1];
const contextPath = (pr) => plain(pr.java.settings.get('server.servlet.context-path')).replace(/\/$/, '');
const servicePort = (pr) => {
  const v = plain(pr.java.settings.get('server.port'));
  return /^\d+$/.test(v) && v !== '0' ? v : pr.java.settings.has('server.port') ? '' : '8080';
};
function health(pr) {
  const s = pr.java.settings;
  const service = folderTree(pr.need('service'));
  const actuator = service.list.some(
    (f) => /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/.test(f) && /actuator/.test(service.read(f)),
  );
  if (!actuator || s.has('management.server.port')) return '';
  return `${contextPath(pr)}${plain(s.get('management.endpoints.web.base-path')) || '/actuator'}/health`;
}
const stubFolder = (pr) => {
  const o = (pr.cfg.outputs || []).find((x) => x.per === 'stub' && x.path !== PLACEHOLDER);
  return o ? path.posix.dirname(`${o.path.split('{{')[0]}x`).replace(/^\.$/, '') : '';
};
const testCommand = (pr) => {
  // Only the new tests: the old ones still call a shared environment.
  const kit = isFile(pr.k('kit.json')) && json(pr.k('kit.json')).package;
  if (kit && isFile(pr.p('pom.xml'))) return `mvn -B test '-Dtest=**/${kit.split('.').pop()}/*Test'`;
  if (!isFile(pr.p('pom.xml'))) return isFile(pr.p('gradlew')) ? 'sh gradlew test' : '';
  return /failsafe|serenity/.test(read(pr.p('pom.xml'))) ? 'mvn -B verify' : 'mvn -B test';
};

// The address of a part instead of the address in the settings. The name decides, the old value is never shown.
function target(name, value, s) {
  const n = name.toLowerCase();
  const d = main(s);
  // The schema that the service asks for stays. Other options, for example for certificates, belong to the old server.
  const option = /[?&](currentSchema=[\w,$]+)/.exec(value);
  const jdbc = `${d.jdbc(env('database'), d.port, env('dbService'))}${option ? `?${option[1]}` : ''}`;
  if (/^r2dbc:/.test(value)) return d.key === 'postgres' ? jdbc.replace(/^jdbc:/, 'r2dbc:') : null;
  if (/^jdbc:/.test(value) && !d.isJdbc.test(value)) return null;
  if (/^jdbc:/.test(value) || /datasource.*url|jdbc.?url|(db|database|oracle|postgres(ql)?|pg).?url/.test(n))
    return jdbc;
  const kind = (re) => re.test(n);
  if (kind(/redis/)) {
    if (kind(/port$/)) return WAIT.redis;
    if (kind(/url|uri/)) return `redis://${env('redis')}:${WAIT.redis}`;
    if (kind(/host|address|node|server/))
      return kind(/host$/) ? env('redis') : `${env('redis')}:${WAIT.redis}`;
    return null;
  }
  if (kind(/kafka/)) return kind(/server|broker|url|host/) ? `${env('kafka')}:${WAIT.kafka}` : null;
  if (kind(/rabbit/)) {
    if (kind(/port$/)) return WAIT.rabbitmq;
    if (kind(/host$/)) return env('rabbitmq');
    if (kind(/address|url/)) return `${env('rabbitmq')}:${WAIT.rabbitmq}`;
    if (kind(/user/)) return env('mqUser');
    return kind(/pass/) ? env('mqPassword') : null;
  }
  if (kind(/datasource|r2dbc|(^|[_.-])(db|database|oracle|jdbc|pg|postgres)/)) {
    if (kind(/user/)) return env('dbUser');
    if (kind(/pass|pwd/)) return env('dbPassword');
    if (kind(/host$/)) return env('database');
    if (kind(/port$/)) return d.port;
    if (kind(/(^|[_.-])(db|database|pg|postgres(ql)?)[_.-]?(name|database|db)$/)) return env('dbService');
    return null;
  }
  if (!s.parts.stubs) return null;
  if (/^https?:/.test(value))
    return `http://${env('stubs')}:${env('stubsPort')}${(/^https?:\/\/[^/]+(\/[^\s?#]*)/.exec(value) || [])[1] || ''}`.replace(
      /\/$/,
      '',
    );
  return null;
}
const variable = (key) =>
  key
    .toUpperCase()
    .replace(/[.[\]]+/g, '_')
    .replace(/-/g, '')
    .replace(/_$/, '');
function serviceEnv(pr, s) {
  const out = {};
  const other = otherDatabases(pr.java, pr.dialect);
  for (const [key, value] of pr.java.settings) {
    if (/^(management|springdoc|swagger|info|server|logging)\b/.test(key)) continue;
    const m = /^\$\{([\w.-]+)(?::(.*))?\}$/.exec(value);
    const old = m ? m[2] || '' : value;
    // The address of another database than Oracle. Only a person knows where it leads to in the tests.
    if (other.owns(key)) {
      if (/(url|uri|host|port|username|user|password)$/i.test(key))
        out[variable(m ? m[1] : key)] = PLACEHOLDER;
      continue;
    }
    let v = target(key, old, s);
    if (v === null && /(^|[.-])(url|uri|host|hosts|addresses|endpoint)$/.test(key))
      v = m && !old && s.parts.stubs ? `http://${env('stubs')}:${env('stubsPort')}` : PLACEHOLDER;
    if (v !== null) out[variable(m ? m[1] : key)] = v;
  }
  return out;
}
function testsEnv(pr, s, ref) {
  const names = new Set(ref ? ref.env : []);
  for (const t of pr.tests.types)
    for (const m of t.code.matchAll(/env\w*\s*\(\s*(?:\)\s*\.\s*\w+\s*\(\s*)?"([A-Z][A-Z\d_]+)"/gi))
      names.add(m[1]);
  const http = `http://${env('service')}:${env('port')}`;
  const out = {};
  for (const n of names) {
    if (/^(PATH|HOME|JAVA_HOME|MAVEN_\w+|BUILD_\w+|REPORT_WAIT)$/.test(n)) continue;
    if (/(STUB|MOCK|MOUNTEBANK|IMPOSTER)/.test(n) && s.parts.stubs)
      out[n] = /HOST/.test(n)
        ? env('stubs')
        : /PORT/.test(n)
          ? env('stubsPort')
          : `http://${env('stubs')}:${s.parts.stubs === 'mountebank' ? '2525' : env('stubsPort')}`;
    else if (/^(SERVICE|APP|API|BASE|TARGET|SERVER)_?(BASE_?)?(URL|URI)$/.test(n)) out[n] = http;
    else if (/^(SERVICE|APP|API|TARGET|SERVER)_HOST$/.test(n)) out[n] = env('service');
    else if (/^(SERVICE|APP|API|TARGET|SERVER)_PORT$/.test(n)) out[n] = env('port');
    else out[n] = target(n, '', s) || PLACEHOLDER;
  }
  return out;
}

// What the endpoints of the service need, from the analysis of the code.
function needs(pr) {
  const out = { database: false, redis: false, kafka: false, rabbitmq: false, stubs: false };
  for (const e of pr.endpoints) {
    const t = trace(pr.java, e.method);
    if (t.tables.length || t.routines.length) out.database = true;
    if (t.cache.length) out.redis = true;
    if (t.downstream.length) out.stubs = true;
    for (const m of t.messaging) out[/^Kafka/.test(m) ? 'kafka' : 'rabbitmq'] = true;
  }
  for (const k of pr.java.settings.keys()) {
    if (/datasource.*url/.test(k)) out.database = true;
    if (/redis.*(host|url|nodes|address)/.test(k)) out.redis = true;
    if (/kafka.*servers/.test(k)) out.kafka = true;
    if (/rabbit.*(host|addresses)/.test(k)) out.rabbitmq = true;
  }
  return out;
}
// The kind of stub files that the templates of the kit write.
const kitStubs = (pr) => {
  const f = pr.k('templates/stub.json.tpl');
  if (!isFile(f) || /TESTFERRY-SAMPLE/.test(read(f))) return '';
  return /"predicates"/.test(read(f)) ? 'mountebank' : /"urlPath/.test(read(f)) ? 'wiremock' : '';
};
function proposeParts(need, ref, here, kit) {
  const seen = (k) => Boolean((ref && ref.at[k]) || here.at[k]);
  const part = (k) => (need[k] ? true : seen(k) ? PLACEHOLDER : false);
  const tool = kit || TOOLS.find((t) => ref && ref.at[t]) || TOOLS.find((t) => here.at[t]);
  return {
    database: part('database'),
    stubs: tool || (need.stubs ? PLACEHOLDER : false),
    redis: part('redis'),
    kafka: part('kafka'),
    rabbitmq: part('rabbitmq'),
    jenkins: true,
  };
}

const stackFile = (pr) => pr.k('stack.json');
const save = (pr, s) => write(stackFile(pr), `${JSON.stringify(s, null, 2)}\n`);
// A part that was switched on later gets its open values.
function complete(s) {
  for (const f of FIELDS)
    if ((!f.part || (s.parts[f.part] && !open(s.parts[f.part]))) && get(s, f.key) === undefined)
      set(s, f.key, PLACEHOLDER);
  return s;
}
function load(pr) {
  if (!isFile(stackFile(pr))) fail(`No setup is planned yet. Run: ${pr.cmd('stack --like <branch>')}`);
  const s = json(stackFile(pr));
  for (const k of ['parts', 'files', 'service', 'tests'])
    if (!s[k] || typeof s[k] !== 'object') fail(`${pr.rel(stackFile(pr))}: "${k}" is missing`);
  return complete(s);
}
function questions(pr, s) {
  const out = [];
  for (const k of Object.keys(s.parts))
    if (open(s.parts[k]))
      out.push({
        key: `parts.${k}`,
        ask: k === 'stubs' ? 'Stub server: mountebank or wiremock' : `Does this service need ${k}? yes or no`,
        rule: k === 'stubs' ? 'tool' : 'yesno',
        optional: k === 'stubs' ? 'no stubs are needed' : '',
      });
  for (const f of FIELDS)
    if (open(get(s, f.key)) && (!f.part || (s.parts[f.part] && !open(s.parts[f.part]))))
      out.push({
        ...f,
        ask: typeof f.ask === 'function' ? f.ask(s) : f.ask,
        suggestion: f.suggest ? f.suggest(pr, s) : '',
      });
  for (const [part, text] of [
    ['service', 'the service'],
    ['tests', 'the tests'],
  ])
    for (const [k, v] of Object.entries(s[part].env || {}))
      if (open(v))
        out.push({
          key: `${part}.env.${k}`,
          ask: `Variable ${k} of ${text}`,
          rule: 'text',
          optional: 'it is not needed',
        });
  for (const q of out) {
    const at = (s.seen || {})[q.at || q.part || (q.key.split('.')[1] === 'stubs' ? 'stubs' : '')];
    if (at) q.see = at;
  }
  return out;
}
// Checks one answer and gives the value to store.
function answer(q, text) {
  const v = text.trim();
  if (!v || v === '-') {
    if (!v && q.suggestion) return answer({ ...q, suggestion: '' }, q.suggestion);
    if (q.optional) return '';
    return fail('Please enter a value');
  }
  if (q.rule === 'yesno')
    return /^y(es)?$|^true$/i.test(v) ? true : /^no?$|^false$/i.test(v) ? false : fail('yes or no?');
  if (q.rule === 'tool') return TOOLS.includes(v) ? v : fail(`testferry has files for: ${TOOLS.join(', ')}`);
  if (q.rule === 'ports')
    return v
      .split(/[\s,]+/)
      .map((p) => (RULES.port[0].test(p) ? Number(p) : fail(`"${p}" ${RULES.port[1]}`)));
  const [re, why] = RULES[q.rule];
  if (!re.test(v) || (v.includes("'") && q.rule !== 'text')) fail(`"${v}" ${why}`);
  return q.rule === 'port' ? Number(v) : v;
}
function store(s, key, value) {
  const [a, b, c] = key.split('.');
  if (a === 'parts') s.parts[b] = value === '' ? false : value;
  else if (b === 'env') {
    if (value === '') delete s[a].env[c];
    else s[a].env[c] = value;
  } else s[a][b] = value;
}
const known = (key, s) => {
  const [a, b, ...c] = key.split('.');
  if (a === 'parts' && b in s.parts) return { key, rule: b === 'stubs' ? 'tool' : 'yesno', optional: 'x' };
  if (['service', 'tests'].includes(a) && b === 'env' && /^[A-Z_][A-Z\d_]*$/i.test(c.join('.')))
    return { key, rule: 'text', optional: 'x' };
  return FIELDS.find((f) => f.key === key);
};

function show(pr, s) {
  const row = (state, name, text) => console.log(`${state.padEnd(7)} ${name.padEnd(12)} ${text}`.trimEnd());
  const at = (k) => (s.seen[k] ? `reference: ${s.seen[k]}` : '');
  for (const f of generated(pr, s, true).groups)
    row(
      f.keep ? 'keep' : 'create',
      f.name,
      `${f.path}${f.keep ? ' exists already' : ''}${s.seen[f.name] ? `, ${at(f.name)}` : ''}`,
    );
  for (const [k, v] of Object.entries(s.parts))
    if (k !== 'jenkins') {
      const why = s.needs.includes(k)
        ? 'the service uses it'
        : s.seen[k]
          ? 'only the reference has it'
          : 'nothing uses it';
      row(
        open(v) ? 'ASK' : v ? 'create' : 'no',
        k,
        `${typeof v === 'string' && !open(v) ? `${v}, ` : ''}${why}${s.seen[k] ? `, ${at(k)}` : ''}`,
      );
    }
}
function next(pr, s) {
  const q = questions(pr, s);
  const f = pr.rel(stackFile(pr));
  if (q.length) {
    console.log(`\n${q.length} values are open:`);
    for (const x of q)
      console.log(
        `  ${x.key.padEnd(24)} ${x.ask}${x.suggestion ? ` [${x.suggestion}]` : ''}${x.see ? ` (see ${x.see})` : ''}`,
      );
    console.log(`\nNEXT user: enter the values, or write them into ${f}\nRUN  ${pr.cmd('stack fill')}`);
  } else console.log(`\nNEXT user: check ${f}, then write the files\nRUN  ${pr.cmd('stack write')}`);
}

// YAML for the values: maps, lists and scalars. Strings are always quoted, so nothing changes its meaning.
function yaml(v, indent = '') {
  return Object.entries(v)
    .map(([k, x]) => {
      if (Array.isArray(x))
        return x.length
          ? `${indent}${k}:\n${x.map((i) => `${indent}  - ${JSON.stringify(i)}\n`).join('')}`
          : `${indent}${k}: []\n`;
      if (x && typeof x === 'object')
        return Object.keys(x).length ? `${indent}${k}:\n${yaml(x, `${indent}  `)}` : `${indent}${k}: {}\n`;
      return `${indent}${k}: ${typeof x === 'string' ? JSON.stringify(x) : x}\n`;
    })
    .join('');
}
const TOKENS = {
  dbUser: '{{ .Values.database.user }}',
  dbPassword: '{{ .Values.database.password }}',
  dbService: '{{ .Values.database.service }}',
  mqUser: 'tests',
  mqPassword: 'tests',
  port: '{{ .Values.service.port }}',
  stubsPort: '{{ first .Values.stubs.ports }}',
};
const HOSTS = ['service', 'database', 'stubs', 'redis', 'kafka', 'rabbitmq'];
const expand = (v) =>
  String(v).replace(/\{(\w+)\}/g, (m, k) =>
    HOSTS.includes(k)
      ? `{{ .Release.Name }}-${k}`
      : Object.prototype.hasOwnProperty.call(TOKENS, k)
        ? TOKENS[k]
        : m,
  );
const expandAll = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, expand(v)]));
const size = (cpu, memory) => ({ requests: { cpu, memory } });

const hasSchema = (pr) => Boolean(pr.cfg.initSchema) && !open(pr.cfg.initSchema);
const schemaPath = (pr) => (hasSchema(pr) ? posix(path.relative(pr.repo, pr.need('initSchema'))) : '');
function values(pr, s) {
  const p = s.parts;
  const wait = Object.keys(WAIT).filter((k) => p[k]);
  const list = (names) =>
    names.map((k) =>
      k === 'stubs'
        ? expand(`{stubs}:${s.stubs.ports[0]}`)
        : k === 'service'
          ? expand('{service}:{port}')
          : expand(`{${k}}:${waitPort(s, k)}`),
    );
  const stubsWait = p.stubs && s.stubs.files ? ['stubs'] : [];
  const out = {
    imagePullSecret: s.cluster.pullSecret,
    serviceAccount: s.cluster.serviceAccount,
    nodeSelector: {},
    tolerations: [],
    service: {
      image: '',
      port: s.service.port,
      health: s.service.health,
      waitFor: list([...wait, ...stubsWait]),
      env: expandAll(s.service.env),
      resources: size('250m', '768Mi'),
    },
    tests: {
      image: '',
      scripts: s.files.scripts,
      timeoutSeconds: 3600,
      waitFor: list(['service', ...stubsWait]),
      env: expandAll(s.tests.env),
      resources: size('500m', '1Gi'),
    },
  };
  if (p.database) {
    const postgres = main(s).key === 'postgres';
    out.database = {
      image: s.database.image,
      port: Number(main(s).port),
      service: s.database.service,
      user: s.database.user,
      password: s.database.password,
      initFolder: s.database.initFolder,
      schema: schemaPath(pr),
      // Succeeds when the schema is loaded and the database answers. PostgreSQL starts twice at the first time.
      ready: postgres
        ? ['sh', '-c', 'test -f /tmp/schema-loaded && pg_isready -q -h 127.0.0.1']
        : ['test', '-f', '/tmp/schema-loaded'],
      env: postgres
        ? {
            POSTGRES_USER: expand('{dbUser}'),
            POSTGRES_PASSWORD: expand('{dbPassword}'),
            POSTGRES_DB: expand('{dbService}'),
          }
        : {
            ORACLE_RANDOM_PASSWORD: 'true',
            APP_USER: expand('{dbUser}'),
            APP_USER_PASSWORD: expand('{dbPassword}'),
            DB_SERVICE: expand('{dbService}'),
            SCHEMA_RUN_AS: s.database.runAs || 'user',
          },
      resources: postgres ? size('250m', '512Mi') : size('1', '2Gi'),
    };
  }
  if (p.stubs)
    out.stubs = {
      image: s.stubs.image,
      ports: s.stubs.ports,
      files: s.stubs.files,
      resources: size('100m', '256Mi'),
    };
  if (p.redis) out.redis = { image: s.redis.image, env: {}, resources: size('50m', '64Mi') };
  if (p.kafka)
    out.kafka = {
      image: s.kafka.image,
      env: {
        KAFKA_NODE_ID: '1',
        KAFKA_PROCESS_ROLES: 'broker,controller',
        KAFKA_LISTENERS: 'PLAINTEXT://:9092,CONTROLLER://:9093',
        KAFKA_ADVERTISED_LISTENERS: expand('PLAINTEXT://{kafka}:9092'),
        KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',
        KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
        KAFKA_CONTROLLER_QUORUM_VOTERS: '1@127.0.0.1:9093',
        KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
        KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
        KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
      },
      resources: size('250m', '512Mi'),
    };
  if (p.rabbitmq)
    out.rabbitmq = {
      image: s.rabbitmq.image,
      env: { RABBITMQ_DEFAULT_USER: expand('{mqUser}'), RABBITMQ_DEFAULT_PASS: expand('{mqPassword}') },
      resources: size('100m', '256Mi'),
    };
  return out;
}

// All files of the setup. With "names", only the groups, as long as values are still open.
function generated(pr, s, names = false) {
  const own = new Set(Object.keys(s.written || {}));
  const foreign = (f) => isFile(pr.p(f)) && !own.has(f);
  const { chart, dockerfile, scripts, jenkinsfile } = s.files;
  const groups = [
    { name: 'chart', path: chart, keep: foreign(`${chart}/Chart.yaml`) },
    { name: 'dockerfile', path: dockerfile, keep: foreign(dockerfile) },
    { name: 'install', path: scripts, keep: foreign(`${scripts}/env.sh`) },
  ];
  if (s.parts.jenkins) groups.push({ name: 'jenkins', path: jenkinsfile, keep: foreign(jenkinsfile) });
  if (names) return { groups };
  const text = (f) => read(path.join(FILES, f));
  const maven = /\bmvnw?\b/.test(s.tests.command);
  const fill = {
    name: dns(pr.name),
    up: scripts
      .split('/')
      .map(() => '..')
      .join('/'),
    namespace: s.cluster.namespace,
    eksCluster: s.cluster.eksName,
    eksRegion: s.cluster.eksRegion,
    repository: s.tests.repository,
    chart,
    dockerfile,
    scripts,
    baseImage: s.tests.baseImage,
    command: s.tests.command,
    report:
      isFile(pr.p('pom.xml')) && /serenity-maven-plugin/.test(read(pr.p('pom.xml')))
        ? 'mvn -B -q serenity:aggregate || echo "no Serenity report"'
        : ': # no report plugin in pom.xml',
    mount: maven ? '--mount=type=secret,id=maven,target=/root/.m2/settings.xml ' : '',
    prepare: maven
      ? 'mvn -B -q test -Dtest=NoSuchTest -DfailIfNoTests=false -Dsurefire.failIfNoSpecifiedTests=false'
      : /gradlew/.test(s.tests.command)
        ? 'sh gradlew testClasses'
        : 'true',
    agent: s.jenkins && s.jenkins.agent !== 'any' ? `{ label '${s.jenkins.agent}' }` : 'any',
    deployments: [
      'service',
      ...['database', 'stubs', 'redis', 'kafka', 'rabbitmq'].filter((k) => s.parts[k]),
    ].join(' '),
  };
  const put = (t) => t.replace(/@([a-zA-Z]+)@/g, (m, k) => (k in fill ? fill[k] : m));
  const out = {};
  const keep = (n) => groups.find((g) => g.name === n).keep;
  if (!keep('chart')) {
    out[`${chart}/Chart.yaml`] =
      `apiVersion: v2\nname: ${path.posix.basename(chart)}\ndescription: The service with its database, stubs, cache and broker, and a Job that runs the component tests\ntype: application\nversion: 1.0.0\n`;
    out[`${chart}/values.yaml`] =
      `# Written by testferry from stack.json. The pipeline sets service.image and tests.image.\n${yaml(values(pr, s))}`;
    const parts = ['_helpers.tpl', 'service.yaml', 'tests.yaml'];
    if (s.parts.stubs) parts.push(`stubs-${s.parts.stubs}.yaml`);
    for (const k of Object.keys(WAIT)) if (s.parts[k]) parts.push(`${k}.yaml`);
    for (const f of parts)
      out[`${chart}/templates/${f.replace(/^stubs-\w+/, 'stubs')}`] = text(`chart/templates/${f}`);
  }
  if (!keep('install')) {
    const list = [...SCRIPTS];
    if (s.parts.database && s.database.initFolder) list.push('load-schema.sh');
    if (s.parts.stubs === 'mountebank' && s.stubs.files) list.push('mountebank.js');
    const source = (f) =>
      f === 'load-schema.sh' && main(s).key === 'postgres' ? 'load-schema-postgres.sh' : f;
    for (const f of list) out[`${scripts}/${f}`] = put(text(`ci/${source(f)}`));
  }
  if (!keep('dockerfile')) {
    out[dockerfile] = put(text('Dockerfile'));
    if (!foreign('.dockerignore')) out['.dockerignore'] = text('dockerignore');
  }
  if (s.parts.jenkins && !keep('jenkins')) out[jenkinsfile] = put(text('Jenkinsfile'));
  return { groups, files: out };
}

const actions = {
  plan(pr, args, opt) {
    const here = inspectTree(folderTree(pr.repo), pr.dialect.key);
    const like = opt.like || (isFile(stackFile(pr)) && json(stackFile(pr)).reference) || '';
    const ref = like ? inspectTree(openTree(pr.repo, WS, like), pr.dialect.key) : null;
    const need = needs(pr);
    const free = (f) => (isFile(pr.p(f)) ? `${f}.component-test` : f);
    let s;
    if (isFile(stackFile(pr))) s = load(pr);
    else {
      s = {
        reference: like,
        dbKind: pr.dialect.key,
        files: {
          chart: here.chart || `helm/${dns(pr.name)}`,
          dockerfile: free('Dockerfile'),
          scripts: 'ci',
          jenkinsfile: free('Jenkinsfile'),
        },
        parts: proposeParts(need, ref, here, kitStubs(pr)),
        cluster: {},
        service: {},
        tests: {},
      };
      s.service.env = serviceEnv(pr, s);
      s.tests.env = testsEnv(pr, s, ref);
      if (s.parts.database) {
        const at = hasSchema(pr) ? pr.need('initSchema') : '';
        const init = !at ? '' : isFile(at) ? read(at) : walk(at, ['.sql']).map(read).join('\n');
        const sys =
          /^\s*(CREATE\s+USER|ALTER\s+SESSION\s+SET\s+(CONTAINER|CURRENT_SCHEMA)|CONN(ECT)?\s)/im.test(init);
        s.database = { runAs: sys ? 'sys' : 'user' };
      }
    }
    s.reference = like;
    s.needs = Object.keys(need).filter((k) => need[k]);
    const places = ref ? { ...ref.at } : {};
    places.stubs = places.mountebank || places.wiremock || places.mockserver;
    s.seen = Object.fromEntries(
      ['chart', 'dockerfile', 'jenkins', 'install', ...Object.keys(s.parts)]
        .filter((k) => places[k])
        .map((k) => [k, places[k]]),
    );
    save(pr, complete(s));
    console.log(
      ref
        ? `Reference ${like}, read only. Nothing is copied from it.\n`
        : `No reference. Name a branch or folder that is set up already: ${pr.cmd('stack --like <branch>')}\n`,
    );
    show(pr, s);
    if (ref) {
      const notes = [];
      if (ref.at.mockserver)
        notes.push(`the reference uses MockServer (${ref.at.mockserver}). testferry has no files for it`);
      if (ref.extra.length)
        notes.push(
          `the chart of the reference also has: ${ref.extra.join(', ')}. testferry does not write these`,
        );
      for (const n of notes) console.log(`WARN    ${n}`);
    }
    for (const kind of otherDatabases(pr.java, pr.dialect).kinds) {
      const key = { 'SQL Server': 'sqlserver', PostgreSQL: 'postgres', Oracle: 'oracle' }[kind];
      const at = key && ref ? ref.at[key] : '';
      console.log(
        `WARN    the service also uses ${kind}. testferry writes no container, schema or data for it${at ? ` (reference: ${at})` : ''}`,
      );
    }
    if (s.parts.database && !hasSchema(pr))
      console.log(
        `WARN    there is no init schema for the temporary database yet. RUN ${pr.cmd('schema pull')}`,
      );
    const lost = missingClasses(pr);
    if (lost.length)
      console.log(
        `WARN    the templates use ${lost.join(', ')}, which this branch does not have. testferry can write its own classes and templates. RUN ${pr.cmd('kit')}`,
      );
    next(pr, s);
  },
  async fill(pr, args, opt, ask) {
    const s = load(pr);
    if (!ask) {
      next(pr, s);
      return 2;
    }
    console.log(
      'Enter takes the value in [ ]. "-" leaves an optional value empty. Ctrl+C stops, the answers so far are kept.',
    );
    for (let q = questions(pr, s); q.length; q = questions(pr, complete(s))) {
      const x = q[0];
      const text = `\n${x.see ? `see ${x.see} in ${s.reference}\n` : ''}${x.optional ? `(empty: ${x.optional})\n` : ''}${x.ask}${x.suggestion ? ` [${x.suggestion}]` : ''}: `;
      store(s, x.key, await repeat(ask, text, (v) => answer(x, v)));
      save(pr, s);
    }
    next(pr, s);
  },
  set(pr, args) {
    const s = load(pr);
    if (!args.length) fail(`Usage: ${CMD} stack set <name>=<value> ..., for example service.port=8080`);
    for (const a of args) {
      const i = a.indexOf('=');
      const q = i > 0 && known(a.slice(0, i), s);
      if (!q)
        fail(
          `Unknown value: ${a}. Open: ${
            questions(pr, s)
              .map((x) => x.key)
              .join(', ') || 'none'
          }`,
        );
      store(s, q.key, answer(q, a.slice(i + 1)));
      complete(s);
    }
    save(pr, s);
    next(pr, s);
  },
  write(pr, args, opt) {
    const s = load(pr);
    const q = questions(pr, s);
    if (q.length) {
      next(pr, s);
      return 1;
    }
    for (const f of FIELDS)
      if ((!f.part || s.parts[f.part]) && String(get(s, f.key)) !== '')
        answer({ ...f, suggestion: '' }, String(get(s, f.key)));
    for (const [k, v] of Object.entries(s.files))
      if (!RULES.folder[0].test(v)) fail(`"files.${k}": "${v}" ${RULES.folder[1]}`);
    if (s.parts.stubs && !TOOLS.includes(s.parts.stubs)) fail(`testferry has files for: ${TOOLS.join(', ')}`);
    if (s.parts.database && s.database.initFolder) {
      if (!hasSchema(pr)) fail(`There is no init schema yet. Run: ${pr.cmd('schema pull')}`);
      if (schemaPath(pr).startsWith('..'))
        fail(
          'The init schema lies outside the test repository, so it cannot travel in the image of the tests',
        );
    }
    const on = protectedBranch(pr.repo);
    if (on && !opt.force) fail(`The test repository is on ${on}. Create a branch first, or use --force`);
    const { groups, files } = generated(pr, s);
    s.written = s.written || {};
    let edited = 0;
    for (const g of groups.filter((x) => x.keep))
      console.log(`keep    ${g.path} exists already, testferry did not write it`);
    for (const [f, text] of Object.entries(files)) {
      const there = isFile(pr.p(f)) ? read(pr.p(f)) : null;
      if (there !== null && there !== text && hash(there) !== s.written[f] && !opt.force) {
        edited++;
        console.log(`EDITED  ${f} was changed by hand. Use --force to replace it`);
        continue;
      }
      if (there !== text) write(pr.p(f), text);
      s.written[f] = hash(text);
      console.log(`${there === null ? 'create ' : there === text ? 'same   ' : 'update '} ${f}`);
    }
    // Files of a part that was switched off, as long as nobody changed them.
    for (const f of Object.keys(s.written).filter((x) => !(x in files))) {
      if (isFile(pr.p(f)) && hash(read(pr.p(f))) === s.written[f]) {
        fs.rmSync(pr.p(f));
        console.log(`remove  ${f}`);
      }
      delete s.written[f];
    }
    save(pr, s);
    const own = json(pr.k('config.json'));
    if (!own.cluster || !own.cluster.chart) {
      own.cluster = { ...(own.cluster || {}), chart: s.files.chart };
      write(pr.k('config.json'), `${JSON.stringify(own, null, 2)}\n`);
      console.log(`update  ${pr.conf}: "cluster"`);
    }
    console.log(`\nRUN  ${pr.cmd('cluster')}`);
    return edited ? 1 : 0;
  },
};
const stackCommands = {
  async stack(pr, args, opt, ask = undefined) {
    const [action = 'plan', ...rest] = args;
    if (!Object.prototype.hasOwnProperty.call(actions, action))
      fail(`Usage: ${CMD} stack [fill | set | write] [--like <branch or folder>]`);
    const prompt = action === 'fill' ? (ask === undefined ? terminal() : ask) : null;
    try {
      return await actions[action](pr, rest, opt, prompt);
    } finally {
      if (prompt && prompt.close) prompt.close();
    }
  },
};

module.exports = { target, yaml, answer, stackCommands };
