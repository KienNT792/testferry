'use strict';
const { isFile, uniq, fail, write } = require('./util');
const { json, caseName } = require('./project');
const { analyse, packet, skeleton } = require('./packet');
const { showNext } = require('./next');
const { fingerprint, lockDiff, saveLock } = require('./changes');

const DEFAULT_FIRST_ID = 100001;
function nextId(pr) {
  const used = pr.names().flatMap((n) => json(pr.caseFile(n)).cases.map((c) => Number(c.id)));
  return Math.max((pr.cfg.firstId || DEFAULT_FIRST_ID) - 1, ...used.filter(Number.isFinite)) + 1;
}

const prepCommands = {
  prep(pr, args, opt) {
    if (!args.length)
      fail('Usage: testferry prep "POST /orders" [--name CreateOrder] [--old OldTest,OtherTest#method]');
    const endpoint = pr.endpoint(args.join(' '));
    const name = opt.name || caseName(endpoint);
    if (!/^[A-Za-z]\w*$/.test(name)) fail('--name must be a valid Java name');
    const file = pr.caseFile(name);
    const key = `${endpoint.verb} ${endpoint.path}`;
    const exists = isFile(file);
    if (exists && json(file).endpoint !== key)
      fail(`${name} is the case file of ${json(file).endpoint}. Choose another --name`);

    const a = analyse(pr, endpoint, opt.old ? opt.old.split(',') : null);
    const now = fingerprint(pr, endpoint, a.trace);
    const changed = lockDiff(pr, name, now) || [];
    const { text, deps } = packet(pr, name, a, changed);
    const target = pr.k(`work/${name}.md`);
    write(target, text);
    if (!exists) write(file, JSON.stringify(skeleton(pr, name, a, nextId(pr)), null, 2) + '\n');

    const direct = deps.filter((d) => d[0] !== 'related table');
    const missing = uniq(direct.filter((d) => /^MISSING/.test(d[2])).map((d) => d[1]));
    const unknown = direct.filter((d) => d[2] === 'NOT FOUND').map((d) => d[1]);
    // A changed endpoint has to be built and run again.
    pr.state(name, {
      needs: missing,
      ...(changed.length ? { checked: null, passed: null, failed: null } : {}),
    });
    saveLock(pr, name, now);

    const count = (n, what) => `${n} ${what}`;
    console.log(`Packet: ${pr.rel(target)} (${(text.length / 1000).toFixed(1)}k characters)`);
    console.log(`Case file ${exists ? 'kept' : 'created'}: ${pr.rel(file)}`);
    console.log(
      `${[
        count(a.old.length, 'old tests'),
        count(a.old.flatMap((o) => o.asserts).length, 'assertions'),
        count(a.tables.length, 'tables'),
        count(a.trace.routines.length, 'routines'),
        count(a.trace.downstream.length, 'downstream calls'),
        count(a.design.conditions.length, 'test conditions'),
      ].join(', ')}.`,
    );
    if (unknown.length)
      console.log(
        `In neither the init schema nor the DB repository: ${unknown.join(', ')}. To take them from the shared database: ${pr.cmd(`schema pull ${unknown.join(',')}`)}`,
      );
    showNext(pr, name);
  },
};

module.exports = { prepCommands };
