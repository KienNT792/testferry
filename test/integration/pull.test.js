'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSchema } = require('../../src/sql');
const { project, readJson, readText, writeJson, writeText } = require('../support/workspace');

const SERVER = path.join(__dirname, '../support/mcp-server.js');
const code = (name, type, body, owner = 'APP') => [
  `${owner}.${name}.${type}`,
  `${type} ${owner}.${name} ${body}\n`,
];
const column = (table, name, type, more = {}, owner = 'APP') => {
  const [, base, a = '', b = ''] = /^(\w+(?: \w+)*)(?:\((\w+)(?:,(\d+))?\))?$/.exec(type);
  const isNumber = base === 'NUMBER';
  return [
    owner,
    table,
    name,
    base,
    more.typeOwner || '',
    isNumber ? '22' : a,
    /CHAR/.test(base) ? a : '',
    more.used || (/CHAR/.test(base) ? 'B' : ''),
    isNumber ? a : '',
    isNumber ? b || (a ? '0' : '') : '',
    more.notNull ? 'N' : 'Y',
    more.virtual ? 'YES' : 'NO',
    more.identity ? 'YES' : 'NO',
    more.onNull ? 'YES' : 'NO',
  ];
};
const constraint = (table, name, type, more = {}) => [
  'APP',
  table,
  name,
  type,
  more.generated ? 'GENERATED NAME' : 'USER NAME',
  more.to ? 'APP' : '',
  more.to || '',
  more.rule || 'NO ACTION',
  more.off ? 'DISABLED' : 'ENABLED',
];
// The dictionary of an invented shared database, as Oracle would show it.
function dictionary() {
  const kinds = {
    ACCOUNT: 'TABLE',
    CUSTOMER_ORDER: 'TABLE',
    ORDER_AUDIT: 'TABLE',
    BRANCH: 'TABLE',
    FEE_RULE: 'TABLE',
    V_FEE: 'VIEW',
    SEQ_AUDIT: 'SEQUENCE',
    SEQ_LOW: 'SEQUENCE',
    PKG_FEE: 'PACKAGE',
    PRC_CANCEL_ORDER: 'PROCEDURE',
    PKG_LOG: 'PACKAGE',
    T_LINE: 'TYPE',
    TRG_AUDIT: 'TRIGGER',
    TRG_BRANCH: 'TRIGGER',
  };
  return {
    OBJECTS: [
      ...Object.entries(kinds).map(([n, k]) => ['APP', n, k, 'VALID']),
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'VALID'],
      ['RATES', 'RATE_LIST', 'TABLE', 'VALID'],
      ['SYS', 'ACCOUNT', 'TABLE', 'VALID'],
    ],
    SYNONYMS: [
      ['PUBLIC', 'RATE_ALIAS', 'RATES', 'RATE_LIST', ''],
      ['APP', 'FAR_TABLE', 'OTHER', 'FAR_TABLE', 'HQ_LINK'],
      ['PUBLIC', 'DBMS_LOCK', 'SYS', 'DBMS_LOCK', ''],
    ],
    DEPENDENCIES: [
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'APP', 'PKG_FEE', 'PACKAGE', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'SYS', 'STANDARD', 'PACKAGE', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'PUBLIC', 'DBMS_LOCK', 'SYNONYM', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'SYS', 'V_$SESSION', 'VIEW', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'APP', 'V_FEE', 'VIEW', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'APP', 'PKG_LOG', 'PACKAGE', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'PUBLIC', 'RATE_ALIAS', 'SYNONYM', ''],
      ['APP', 'PKG_FEE', 'PACKAGE BODY', 'APP', 'FAR_TABLE', 'SYNONYM', ''],
      ['APP', 'V_FEE', 'VIEW', 'APP', 'FEE_RULE', 'TABLE', ''],
      ['APP', 'ORDER_AUDIT', 'TABLE', 'APP', 'T_LINE', 'TYPE', ''],
      ['APP', 'TRG_AUDIT', 'TRIGGER', 'APP', 'SEQ_AUDIT', 'SEQUENCE', ''],
    ],
    TRIGGERS: [
      ['APP', 'ORDER_AUDIT', 'APP', 'TRG_AUDIT', 'ENABLED'],
      ['APP', 'ORDER_AUDIT', 'APP', 'TRG_OFF', 'DISABLED'],
      ['APP', 'BRANCH', 'APP', 'TRG_BRANCH', 'ENABLED'],
    ],
    TABLES: [
      ['APP', 'FEE_RULE', 'Y', 'SYS$SESSION', 'NO'],
      ['APP', 'ACCOUNT', 'N', '', 'NO'],
    ],
    COLUMNS: [
      column('ACCOUNT', 'ID', 'NUMBER(18)', { notNull: true }),
      column('ACCOUNT', 'TIER', 'VARCHAR2(10)', { used: 'C' }),
      column('ACCOUNT', 'comment', 'CHAR(3)'),
      column('ACCOUNT', 'DATE', 'DATE'),
      column('ACCOUNT', 'BRANCH_ID', 'NUMBER'),
      column('CUSTOMER_ORDER', 'ID', 'NUMBER(18)', { notNull: true }),
      column('CUSTOMER_ORDER', 'ACCOUNT_ID', 'NUMBER(18)'),
      column('CUSTOMER_ORDER', 'FEE', 'NUMBER(18,2)'),
      column('CUSTOMER_ORDER', 'STATUS', 'VARCHAR2(10)', { notNull: true }),
      column('CUSTOMER_ORDER', 'CHANNEL', 'VARCHAR2(5)', { onNull: true }),
      column('CUSTOMER_ORDER', 'DOUBLE_FEE', 'NUMBER', { virtual: true }),
      column('CUSTOMER_ORDER', 'SINCE', 'TIMESTAMP'),
      column('ORDER_AUDIT', 'ID', 'NUMBER', { identity: true, notNull: true }),
      column('ORDER_AUDIT', 'NO', 'NUMBER'),
      column('ORDER_AUDIT', 'LINE', 'T_LINE', { typeOwner: 'APP' }),
      column('ORDER_AUDIT', 'HASH', 'RAW(16)'),
      column('BRANCH', 'ID', 'NUMBER', { notNull: true }),
      column('FEE_RULE', 'TIER', 'NVARCHAR2(10)'),
      column('FEE_RULE', 'RATE', 'NUMBER(9,6)'),
      column('V_FEE', 'RATE', 'NUMBER'),
      column('RATE_LIST', 'CODE', 'VARCHAR2(5)', {}, 'RATES'),
    ],
    DEFAULTS: [
      ['APP', 'CUSTOMER_ORDER', 'STATUS', "'A & B' "],
      ['APP', 'CUSTOMER_ORDER', 'CHANNEL', "'WEB'"],
      ['APP', 'CUSTOMER_ORDER', 'DOUBLE_FEE', '"FEE"*2'],
      ['APP', 'CUSTOMER_ORDER', 'FEE', 'NULL'],
      ['APP', 'ORDER_AUDIT', 'ID', '"APP"."ISEQ$$_1".nextval'],
      ['APP', 'ORDER_AUDIT', 'NO', '"APP"."SEQ_LOW"."NEXTVAL"'],
    ],
    CONSTRAINTS: [
      constraint('ACCOUNT', 'CK_TIER', 'C'),
      constraint('ACCOUNT', 'SYS_C1', 'C', { generated: true }),
      constraint('ACCOUNT', 'PK_ACCOUNT', 'P'),
      constraint('ACCOUNT', 'FK_BRANCH', 'R', { to: 'PK_BRANCH', rule: 'CASCADE' }),
      constraint('BRANCH', 'PK_BRANCH', 'P'),
      constraint('CUSTOMER_ORDER', 'SYS_C2', 'P', { generated: true }),
      constraint('CUSTOMER_ORDER', 'FK_ACCOUNT', 'R', { to: 'PK_ACCOUNT' }),
      constraint('CUSTOMER_ORDER', 'FK_OLD', 'R', { to: 'PK_ACCOUNT', off: true }),
    ],
    KEYS: [
      ['APP', 'PK_ACCOUNT', 'ACCOUNT'],
      ['APP', 'PK_BRANCH', 'BRANCH'],
    ],
    KEY_COLUMNS: [
      ['APP', 'PK_ACCOUNT', 'ID'],
      ['APP', 'PK_BRANCH', 'ID'],
      ['APP', 'SYS_C2', 'ID'],
      ['APP', 'FK_ACCOUNT', 'ACCOUNT_ID'],
      ['APP', 'FK_BRANCH', 'BRANCH_ID'],
    ],
    CHECKS: [
      ['ACCOUNT', 'APP', 'CK_TIER', "TIER <> 'X'"],
      ['ACCOUNT', 'APP', 'SYS_C1', '"ID" IS NOT NULL'],
    ],
    INDEXES: [
      ['APP', 'ACCOUNT', 'PK_ACCOUNT', 'ID', '1'],
      ['APP', 'ACCOUNT', 'UX_TIER', 'SYS_NC1$', '1'],
      ['APP', 'ACCOUNT', 'UX_TIER', 'BRANCH_ID', '2'],
    ],
    EXPRESSIONS: [['ACCOUNT', 'APP', 'UX_TIER', '1', 'UPPER("TIER")']],
    SEQUENCES: [
      ['APP', 'SEQ_AUDIT', '1', '9'.repeat(28), '1', 'N', '20'],
      ['APP', 'SEQ_LOW', '10', '90', '10', 'Y', '0'],
    ],
    VIEWS: [['APP', 'V_FEE', "SELECT RATE FROM APP.FEE_RULE WHERE TIER <> '&' -- the end"]],
    SOURCE: Object.fromEntries([
      code('PKG_FEE', 'PACKAGE', 'AS\n  FUNCTION CALC_FEE(P IN NUMBER) RETURN NUMBER;\nEND;'),
      code(
        'PKG_FEE',
        'PACKAGE BODY',
        `AS\n  C_PASSWORD VARCHAR2(9) := 'invented1';\n  FUNCTION CALC_FEE(P IN NUMBER) RETURN NUMBER IS\n  BEGIN\n    EXECUTE IMMEDIATE 'DELETE FROM APP.FEE_TEMP';\n    UTL_HTTP.SET_TIMEOUT(1);\n${'    NULL; -- a long body\n'.repeat(900)}    RETURN "APP"."PKG_LOG".N;\n  END;\nEND;`,
      ),
      code('PKG_LOG', 'PACKAGE', 'AS N NUMBER; END;'),
      code(
        'PRC_CANCEL_ORDER',
        'PROCEDURE',
        '(P_ID IN NUMBER) IS\nBEGIN\n  UPDATE CUSTOMER_ORDER SET STATUS = NULL WHERE ID = P_ID;\nEND;',
      ),
      code('T_LINE', 'TYPE', 'AS OBJECT (N NUMBER);'),
      code(
        'TRG_AUDIT',
        'TRIGGER',
        'BEFORE INSERT ON APP.ORDER_AUDIT FOR EACH ROW BEGIN :NEW.NO := APP.SEQ_AUDIT.NEXTVAL; END;',
      ),
    ]),
  };
}
// The test repository has no init schema yet. The workspace has the MCP server that Kiro uses.
function workspace(t, change = (d) => d, approved = true) {
  const w = project(t);
  fs.rmSync(w.tests('docker'), { recursive: true });
  w.edit('config.json', (c) => ({ ...c, initSchema: '?' }));
  if (approved) w.edit('approvals.json', (a) => ({ ...a, dbStructure: true }));
  const d = dictionary();
  writeJson(w.path('rows.json'), change(d) || d);
  writeJson(w.path('.kiro/settings/mcp.json'), {
    mcpServers: {
      'oracle-db': {
        command: process.execPath,
        args: [SERVER, w.path('rows.json')],
        env: { DB_PASSWORD: 'hunter22' },
      },
    },
  });
  w.schema = (f) => w.tests('db/schema', f);
  return w;
}

test('[REQ-28] asks a person before it reads the shared database', (t) => {
  const w = workspace(t, undefined, false);
  const r = w.run('schema', 'pull');
  assert.equal(r.code, 1, r.out);
  assert.match(
    r.out,
    /MCP server "oracle-db"[\s\S]*Never a row of a table[\s\S]*NEXT user.*"dbStructure": true/,
  );
  assert.doesNotMatch(r.out, /hunter22/);
  assert.ok(!fs.existsSync(w.data('work/schema-pull.md')));
});

test('[REQ-28] finds what the service needs, with everything behind it', (t) => {
  const w = workspace(t, (d) => ({ ...d, options: { log: w0(t) } }));
  const r = w.run('schema', 'pull');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /6 names in use, 14 objects/);
  assert.match(r.out, /WARN +FAR_TABLE lies in another database \(link HQ_LINK\)/);
  assert.match(
    r.out,
    /Nothing written yet\. The folder db\/schema will be created[\s\S]*RUN .*schema pull --write/,
  );
  const report = readText(w.data('work/schema-pull.md'));
  assert.match(report, /\| BRANCH +\| TABLE +\| APP +\| parent of ACCOUNT/);
  assert.match(report, /\| RATE_LIST +\| TABLE +\| RATES +\| used by PKG_FEE/);
  // A table that is only a parent brings no triggers, and disabled ones do not count.
  assert.doesNotMatch(report, /TRG_BRANCH|TRG_OFF/);
  assert.ok(!fs.existsSync(w.schema('')));
  // The plan alone does not read any code.
  assert.doesNotMatch(readText(logFile), /ALL_SOURCE|ALL_VIEWS/);
});
let logFile;
const w0 = (t) => {
  logFile = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'testferry-log-')), 'calls');
  t.after(() => fs.rmSync(path.dirname(logFile), { recursive: true }));
  return logFile;
};

test('[REQ-28] writes files that create the same structure', (t) => {
  const w = workspace(t);
  const r = w.run('schema', 'pull', '--write');
  assert.equal(r.code, 0, r.out);
  assert.equal(readJson(w.data('config.json')).initSchema, 'db/schema');
  assert.equal(
    readText(w.schema('30-tables/ACCOUNT.sql')),
    `CREATE TABLE ACCOUNT (
  ID NUMBER(18) NOT NULL,
  TIER VARCHAR2(10 CHAR),
  "comment" CHAR(3),
  "DATE" DATE,
  BRANCH_ID NUMBER,
  CONSTRAINT CK_TIER CHECK (TIER <> 'X'),
  CONSTRAINT PK_ACCOUNT PRIMARY KEY (ID)
);
CREATE UNIQUE INDEX UX_TIER ON ACCOUNT (UPPER("TIER"), BRANCH_ID);
`,
  );
  const order = readText(w.schema('30-tables/CUSTOMER_ORDER.sql'));
  assert.match(
    order,
    /FEE NUMBER\(18, 2\),\n +STATUS VARCHAR2\(10\) DEFAULT 'A & B' NOT NULL,\n +CHANNEL VARCHAR2\(5\) DEFAULT ON NULL 'WEB',\n/,
  );
  assert.match(order, /DOUBLE_FEE NUMBER GENERATED ALWAYS AS \("FEE"\*2\),[\s\S]*\n {2}PRIMARY KEY \(ID\)\n/);
  assert.match(
    readText(w.schema('30-tables/ORDER_AUDIT.sql')),
    /ID NUMBER GENERATED BY DEFAULT AS IDENTITY NOT NULL,\n +NO NUMBER DEFAULT "SEQ_LOW"\."NEXTVAL",\n +LINE T_LINE,\n +HASH RAW\(16\)/,
  );
  assert.match(
    readText(w.schema('30-tables/FEE_RULE.sql')),
    /^CREATE GLOBAL TEMPORARY TABLE FEE_RULE[\s\S]*ON COMMIT PRESERVE ROWS;\n$/,
  );
  assert.equal(
    readText(w.schema('40-foreign-keys/ACCOUNT.sql')),
    'ALTER TABLE ACCOUNT ADD CONSTRAINT FK_BRANCH FOREIGN KEY (BRANCH_ID) REFERENCES BRANCH (ID) ON DELETE CASCADE;\n',
  );
  assert.doesNotMatch(readText(w.schema('40-foreign-keys/CUSTOMER_ORDER.sql')), /FK_OLD/);
  assert.equal(
    readText(w.schema('20-sequences/SEQ_LOW.sql')),
    'CREATE SEQUENCE SEQ_LOW START WITH 10 INCREMENT BY 10 MINVALUE 10 MAXVALUE 90 CYCLE NOCACHE;\n',
  );
  assert.equal(
    readText(w.schema('50-synonyms/RATE_ALIAS.sql')),
    'CREATE OR REPLACE SYNONYM RATE_ALIAS FOR RATE_LIST;\n',
  );
  assert.equal(
    readText(w.schema('60-views/V_FEE.sql')),
    "CREATE OR REPLACE FORCE VIEW V_FEE (RATE) AS\nSELECT RATE FROM FEE_RULE WHERE TIER <> '&' -- the end\n;\n",
  );
  const body = readText(w.schema('80-bodies/PKG_FEE.sql'));
  assert.match(body, /^CREATE OR REPLACE PACKAGE BODY PKG_FEE AS\n/);
  assert.equal(body.split('\n').length, 911);
  assert.match(body, /DELETE FROM FEE_TEMP'[\s\S]*RETURN "PKG_LOG"\.N;\n {2}END;\nEND;\n\/\n$/);
  assert.match(
    readText(w.schema('grants.sql')),
    /GRANT EXECUTE ON SYS\.DBMS_LOCK TO PUBLIC;\nGRANT SELECT ON SYS\.V_\$SESSION TO PUBLIC;/,
  );

  // A person has to look at these places.
  assert.match(r.out, /PACKAGE BODY PKG_FEE may contain a password or a key \(line 2\)/);
  assert.match(r.out, /PKG_FEE calls other systems over the network/);
  assert.match(r.out, /PKG_FEE builds SQL at run time and names FEE_TEMP there.*schema pull FEE_TEMP/);
  assert.match(r.out, /PKG_LOG has no body/);
  assert.doesNotMatch(r.out, /invented1/);

  // init.sql starts every file once, in an order that works, and testferry reads the folder like one file.
  const master = [...readText(w.schema('init.sql')).matchAll(/^@@(.+)$/gm)].map((m) => m[1]);
  assert.equal(new Set(master).size, master.length);
  for (const f of master) assert.ok(fs.existsSync(w.schema(f)), f);
  assert.deepEqual(
    master,
    master.slice().sort((a, b) => Number(a.slice(0, 2)) - Number(b.slice(0, 2))),
  );
  assert.ok(master.indexOf('70-routines/PKG_FEE.sql') < master.indexOf('80-bodies/PKG_FEE.sql'));
  const schema = loadSchema(w.schema(''));
  assert.deepEqual(schema.table('ACCOUNT').pk, ['ID']);
  assert.equal(schema.table('CUSTOMER_ORDER').fks[0].table, 'ACCOUNT');
  assert.match(w.run('schema', 'pull').out, /in the init schema already/);
});

test('[REQ-28] keeps files that exist, and replaces one only when asked', (t) => {
  const w = workspace(t);
  w.run('schema', 'pull', 'PRC_CANCEL_ORDER', '--write');
  const file = w.schema('70-routines/PRC_CANCEL_ORDER.sql');
  const original = readText(file);
  assert.deepEqual(fs.readdirSync(w.schema('')).sort(), ['70-routines', 'init.sql']);
  writeText(
    file,
    'CREATE OR REPLACE PROCEDURE PRC_CANCEL_ORDER(P_ID IN NUMBER) IS\nBEGIN\n  NULL; -- our fake\nEND;\n/\n',
  );
  assert.equal(w.run('schema', 'pull', '--write').code, 0);
  assert.match(readText(file), /our fake/);
  const r = w.run('schema', 'pull', 'PRC_CANCEL_ORDER', '--replace', '--write');
  assert.equal(r.code, 0, r.out);
  assert.equal(readText(file), original);
  // Objects of the database repository go to the same folder.
  fs.rmSync(w.schema('30-tables/FEE_RULE.sql'));
  const added = w.run('schema', 'add', 'FEE_RULE', '--write');
  assert.match(added.out, /Added to db\/schema: TABLE FEE_RULE/);
  assert.match(readText(w.schema('init.sql')), /@@30-tables\/FEE_RULE\.sql/);
});

test('[REQ-28] adds to an init schema that is one file', (t) => {
  const w = workspace(t);
  writeText(w.tests('docker/init.sql'), 'CREATE TABLE ACCOUNT (ID NUMBER);');
  w.edit('config.json', (c) => ({ ...c, initSchema: 'docker/init.sql', dbIgnore: ['PKG_.*'] }));
  const r = w.run('schema', 'pull', '--write');
  assert.match(r.out, /left out by "dbIgnore": PKG_FEE/);
  assert.match(r.out, /Added \d+ objects to docker\/init\.sql/);
  const text = readText(w.tests('docker/init.sql'));
  assert.match(text, /^CREATE TABLE ACCOUNT \(ID NUMBER\);\n/);
  assert.equal(text.match(/CREATE TABLE ACCOUNT\b/g).length, 1);
  assert.ok(text.indexOf('CREATE TABLE CUSTOMER_ORDER') < text.indexOf('ALTER TABLE CUSTOMER_ORDER'));
});

test('[REQ-28] says what it cannot find or decide', (t) => {
  const w = workspace(t, (d) => {
    d.OBJECTS = d.OBJECTS.filter((o) => o[1] !== 'PRC_CANCEL_ORDER');
    d.OBJECTS.push(['OTHER', 'ACCOUNT', 'TABLE', 'VALID']);
    d.session = 'READER';
    delete d.SOURCE['APP.PKG_FEE.PACKAGE BODY'];
  });
  fs.appendFileSync(
    w.path('orders-service/src/main/resources/application.yml'),
    'reports:\n  datasource:\n    url: jdbc:sqlserver://reports:1433\n',
  );
  const r = w.run('schema', 'pull', '--write');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /not found or not visible: PRC_CANCEL_ORDER/);
  assert.match(r.out, /also uses SQL Server\. These names may belong there/);
  assert.match(r.out, /ACCOUNT exists in several schemas: APP, OTHER\. Set "dbSchema"/);
  assert.match(r.out, /source of PACKAGE BODY PKG_FEE is not visible/);
  w.edit('config.json', (c) => ({ ...c, dbSchema: 'app' }));
  assert.doesNotMatch(w.run('schema', 'pull', 'ACCOUNT').out, /several schemas/);
  const servers = w.path('.kiro/settings/mcp.json');
  const one = readJson(servers).mcpServers['oracle-db'];
  writeJson(servers, { mcpServers: { 'oracle-db': one, 'oracle-uat': one } });
  assert.match(w.run('schema', 'pull', 'ACCOUNT').out, /Several database servers: oracle-db, oracle-uat/);
  fs.rmSync(servers);
  assert.match(w.run('schema', 'pull', 'ACCOUNT').out, /No database MCP server found for Oracle/);
});

test('[REQ-28] plans the Kubernetes setup before there is an init schema', (t) => {
  const w = workspace(t);
  const plan = w.run('stack');
  assert.equal(plan.code, 0, plan.out);
  assert.match(plan.out, /WARN +there is no init schema for the temporary database yet\. RUN .*schema pull/);
});

// The DDL as DBMS_METADATA writes it.
const DDL = {
  'TABLE APP.ACCOUNT': `
  CREATE TABLE "APP"."ACCOUNT"
   (\t"ID" NUMBER(18,0) NOT NULL ENABLE,
\t"TIER" VARCHAR2(10 CHAR),
\t"BRANCH_ID" NUMBER,
\t CONSTRAINT "CK_TIER" CHECK (TIER <> 'X') ENABLE,
\t CONSTRAINT "PK_ACCOUNT" PRIMARY KEY ("ID")
  USING INDEX PCTFREE 10 INITRANS 2 STORAGE(INITIAL 65536 NEXT 1048576) TABLESPACE "USERS"  ENABLE
   ) SEGMENT CREATION IMMEDIATE TABLESPACE "USERS";
  CREATE UNIQUE INDEX "APP"."UX_TIER" ON "APP"."ACCOUNT" (UPPER("TIER"), "BRANCH_ID") TABLESPACE "USERS";
   COMMENT ON TABLE "APP"."ACCOUNT"  IS 'DEFAULT ''x''';`,
  'TABLE APP.CUSTOMER_ORDER': `CREATE TABLE "APP"."CUSTOMER_ORDER"
   (\t"ID" NUMBER(18,0) NOT NULL ENABLE,
\t"FEE" NUMBER(18,2) DEFAULT NULL,
\t"STATUS" VARCHAR2(10) DEFAULT 'A & B'  NOT NULL ENABLE,
\t"CHANNEL" VARCHAR2(5) DEFAULT ON NULL 'WEB' NOT NULL ENABLE,
\t"DOUBLE_FEE" NUMBER GENERATED ALWAYS AS ("FEE"*2) VIRTUAL
   )`,
  'TABLE APP.ORDER_AUDIT': `CREATE TABLE "APP"."ORDER_AUDIT"
   (\t"ID" NUMBER GENERATED BY DEFAULT AS IDENTITY MINVALUE 1 NOT NULL ENABLE,
\t"NO" NUMBER DEFAULT "APP"."SEQ_LOW"."NEXTVAL",
   )`,
  'VIEW APP.V_FEE': `CREATE OR REPLACE FORCE EDITIONABLE VIEW "APP"."V_FEE" ("RATE") AS
  SELECT RATE FROM APP.FEE_RULE WHERE TIER <> '&' -- the end`,
};
const allFiles = (w) =>
  Object.fromEntries(
    fs
      .readdirSync(w.schema(''), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => [f, readText(w.schema(f))]),
  );

test('[REQ-28] gets the same files from a server that refuses some queries but returns DDL', (t) => {
  const open = workspace(t);
  open.run('schema', 'pull', '--write');
  const expected = allFiles(open);
  for (const options of [
    { block: 'DBMS_\\w+' },
    { block: 'DBMS_\\w+', quiet: true },
    { block: 'DBMS_\\w+', old: true },
  ]) {
    const w = workspace(t, (d) => ({ ...d, DDL, options }));
    const r = w.run('schema', 'pull', '--write');
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /not readable/);
    assert.deepEqual(allFiles(w), expected, JSON.stringify(options));
  }
});

test('[REQ-28] names what stays unknown when a server refuses too much', (t) => {
  const w = workspace(t, (d) => ({
    ...d,
    options: { block: 'DBMS_\\w+|\\bDELETE_RULE\\b|PRC_CANCEL_ORDER' },
  }));
  const r = w.run('schema', 'pull', '--write');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /default of CUSTOMER_ORDER\.STATUS is not readable.*"dbDdl"/);
  assert.match(r.out, /unique index UX_TIER on ACCOUNT is not readable/);
  assert.match(r.out, /not found or not visible: PRC_CANCEL_ORDER/);
  assert.match(readText(w.schema('40-foreign-keys/ACCOUNT.sql')), /REFERENCES BRANCH \(ID\);/);
});

test('[REQ-28] explains a path that this branch does not have', (t) => {
  const w = workspace(t);
  w.edit('config.json', (c) => ({ ...c, initSchema: 'helm/old/init.sql' }));
  assert.match(
    w.run('schema', 'pull').out,
    /names helm\/old\/init\.sql, which this branch does not have\. Set "initSchema": "\?"/,
  );
  assert.match(w.run('next').out, /NEXT agent: create the init schema[\s\S]*RUN .*schema pull/);
});
