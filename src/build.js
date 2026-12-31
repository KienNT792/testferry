'use strict';
const fs = require('fs');
const { spawnSync } = require('child_process');
const { PLACEHOLDER, read, isFile, fail, write } = require('./util');
const { render } = require('./template');
const { json, placeholders, mask, hash } = require('./project');
const { context, outputs, table, stage } = require('./seed');
const { check } = require('./check');
const { compare } = require('./setup');
const { showNext } = require('./next');

const buildCommands = {
  gen(pr, args, opt) {
    const name = args[0] || fail('Usage: testferry gen <name> [--compare] [--force]');
    const spec = pr.spec(name);
    const open = placeholders(json(pr.caseFile(name)));
    if (open.length)
      fail(
        `${name}.json has ${open.length} open "?": ${open.slice(0, 12).join(', ')}${open.length > 12 ? ', ...' : ''}`,
      );
    if (opt.compare) {
      const d = compare(pr, outputs(pr, spec));
      write(pr.k('work/compare.json'), JSON.stringify({ name, differs: d }));
      showNext(pr, name);
      return d ? 1 : 0;
    }
    const list = outputs(pr, spec);
    const old = pr.state(name).files || {};
    const edited = list.filter((o) => {
      const f = pr.p(o.file);
      return isFile(f) && read(f) !== o.text && old[o.file] !== hash(read(f));
    });
    if (edited.length && !opt.force)
      fail(
        `These files exist and were not written by testferry, or were edited by hand:\n${edited.map((o) => `  ${pr.rel(pr.p(o.file))}`).join('\n')}\nMove the edit into the case file or the template. --force overwrites them.`,
      );
    // Files of an earlier build that this build no longer writes.
    for (const [f, h] of Object.entries(old))
      if (!list.some((o) => o.file === f) && isFile(pr.p(f))) {
        if (hash(read(pr.p(f))) === h) {
          fs.unlinkSync(pr.p(f));
          console.log(`removed ${pr.rel(pr.p(f))}`);
        } else console.log(`note: ${pr.rel(pr.p(f))} is no longer generated, but was edited by hand`);
      }
    const changed = list.some((o) => !isFile(pr.p(o.file)) || read(pr.p(o.file)) !== o.text);
    for (const o of list) write(pr.p(o.file), o.text);
    if (changed) pr.dropResult(name);
    pr.state(name, {
      ...(changed && { built: new Date().toISOString() }),
      files: Object.fromEntries(list.map((o) => [o.file, hash(o.text)])),
    });
    console.log(`${list.length} files: ${list.map((o) => pr.rel(pr.p(o.file))).join(', ')}`);
    return 0;
  },
  check(pr, args) {
    const names = args.length ? args : pr.names();
    if (!names.length) fail(`No case files yet. Run: ${pr.cmd('next')}`);
    let bad = 0;
    for (const n of names) {
      const r = check(pr, n);
      const err = r.filter((x) => x[0] === 'ERROR');
      bad += err.length;
      if (!err.length) pr.state(n, { checked: hash(read(pr.caseFile(n))) });
      console.log(
        `${n}: ${err.length ? `${err.length} errors` : 'ok'}${r.length > err.length ? `, ${r.length - err.length} warnings` : ''}`,
      );
      r.slice(0, 40).forEach((x) => console.log(`  ${x[0]} ${x[1]}`));
      if (r.length > 40) console.log(`  +${r.length - 40} more`);
    }
    return bad ? 1 : 0;
  },
  build(pr, args, opt) {
    const n = args[0] || fail('Usage: testferry build <name> [--run]');
    const g = buildCommands.gen(pr, [n], opt);
    if (g) return g;
    const c = buildCommands.check(pr, [n]);
    // Building again after a failure means: fixed, please try it again.
    if (!c && ['failed', 'blocked', 'partly run'].includes(stage(pr, n))) {
      pr.dropResult(n);
      pr.state(n, { failed: null });
    }
    if (!c && opt.run) return buildCommands.run(pr, [n]);
    showNext(pr, n, c > 0);
    return c;
  },
  run(pr, args) {
    const n = args[0] || fail('Usage: testferry run <name>');
    const h = hash(read(pr.caseFile(n)));
    if (pr.state(n).checked !== h) fail(`Run first: ${pr.cmd(`build ${n}`)}`);
    const ctx = context(pr, pr.spec(n));
    const c = pr.cfg.commands || {};
    const step = (label, cmd) => {
      if (!cmd || cmd === PLACEHOLDER) {
        console.log(`NOT RUN ${label}: no command in ${pr.conf}`);
        return null;
      }
      const line = render(cmd, ctx, `commands.${label}`);
      const t0 = Date.now();
      const r = spawnSync(line, {
        shell: true,
        cwd: pr.repo,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        windowsHide: true,
      });
      const text = mask(`${r.stdout || ''}${r.stderr || ''}`).replace(/\r\n/g, '\n');
      const lf = pr.k(`work/${n}.${label.replace(/\W+/g, '-')}.log`);
      const log = pr.rel(lf);
      write(lf, text);
      const ok = r.status === 0;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${label} (${Math.round((Date.now() - t0) / 1000)}s)`);
      if (!ok) {
        const all = text.split('\n').filter((x) => x.trim());
        const e = all.filter((x) => /\bERROR\b|FAIL|Expected|Actual|ORA-\d+|Exception|expected:/.test(x));
        console.log(
          (e.length ? e : all)
            .slice(0, 25)
            .map((x) => `  ${x.slice(0, 240)}`)
            .join('\n'),
        );
        console.log(`  Full log: ${log}`);
      }
      return ok;
    };
    const end = (ok, patch) => {
      pr.state(n, patch);
      showNext(pr, n);
      return ok ? 0 : 1;
    };
    const bad = { failed: h, passed: null };
    if (step('compile', c.compile) === false) return end(false, bad);
    const one = step('test run 1', c.test);
    if (one === null) return end(true, {});
    if (!one) return end(false, bad);
    const two = step('test run 2', c.test);
    if (!two) {
      console.log('  Run 1 passed and run 2 failed: cleanup or cache clearing is incomplete.');
      return end(false, bad);
    }
    return end(true, { passed: h, failed: null });
  },
  status(pr) {
    const n = pr.names();
    if (!n.length) return console.log('No case files yet.');
    console.log(
      table(
        ['Name', 'Endpoint', 'Cases', 'Status'],
        n.map((x) => {
          const s = json(pr.caseFile(x));
          return [x, s.endpoint, s.cases.length, stage(pr, x)];
        }),
      ),
    );
    return 0;
  },
};

module.exports = { buildCommands };
