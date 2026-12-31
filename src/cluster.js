'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { posix, read, isFile, isDir, uniq, fail } = require('./util');
const { settings } = require('./java');
const { trace } = require('./trace');
const { placeholders, json } = require('./project');
const { outputs } = require('./seed');

// Checks what differs between a test on a developer machine and the same test in a Kubernetes cluster. It reads
// files only: it never calls kubectl, helm, Jenkins or AWS.

const LIMIT = 1048576;
const SKIP = /^(\.git|\.idea|\.kiro|\.gradle|target|node_modules)$/;
function files(dir, out = []) {
  for (const e of isDir(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP.test(e.name)) files(f, out);
    } else if (e.isFile()) out.push(f);
  }
  return out;
}
const isText = (f) => /\.(ya?ml|tpl|conf|properties|txt|json|sh|env)$/i.test(f);
const lines = (f) => read(f).split('\n');
const comment = (l) => /^\s*(#|\/\/|\*|\{\{-?\s*\/\*)/.test(l);

// The simple patterns of .dockerignore and .helmignore.
function ignored(rel, list) {
  let out = false;
  for (const raw of list) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const not = l.startsWith('!');
    const p = l
      .replace(/^!/, '')
      .replace(/^\.?\//, '')
      .replace(/\/$/, '');
    if (globs(p, !l.replace(/\/$/, '').includes('/')).test(rel)) out = !not;
  }
  return out;
}
// A pattern as a regular expression that also matches everything below a folder.
function globs(p, anywhere) {
  const re = p
    .split(/(\*\*\/?|\*|\?)/)
    .map((x) => {
      if (x.startsWith('**')) return '(?:.*/)?'.replace('/', x.endsWith('/') ? '/' : '');
      if (x === '*') return '[^/]*';
      if (x === '?') return '[^/]';
      return x.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${anywhere ? '(?:.*/)?' : ''}${re}(?:/.*)?$`);
}

// Does a line name the file, or a folder that holds it?
function names(line, rel) {
  const parts = rel.split('/');
  return parts.some((p, i) => {
    const prefix = parts
      .slice(0, i + 1)
      .join('/')
      .replace(/[.+*?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[\\s"'=/])(\\./)?${prefix}(/|[\\s"',]|/?\\*|$)`).test(line);
  });
}
const MOVE = /\b(COPY|ADD|cp|mv|rsync|ln|tar|install)\b|--set-file|--from-file|kubectl\s+cp/;

function inspect(pr) {
  const cfg = pr.cfg.cluster;
  const out = [];
  const add = (level, text, at) => out.push({ level, text, at: at || '' });
  const chart = pr.p(cfg.chart || '');
  if (!cfg.chart || !isFile(path.join(chart, 'Chart.yaml'))) {
    add(
      'ERROR',
      `"cluster.chart" is not a Helm chart: ${cfg.chart || 'empty'}. The path starts at the test repository`,
    );
    return out;
  }
  const rel = (f) => posix(path.relative(pr.repo, f));
  const at = (f, i) => `${rel(f)}:${i + 1}`;
  const all = files(pr.repo);
  const inChart = (f) => f.startsWith(chart + path.sep);
  const helmignore = path.join(chart, '.helmignore');
  const dropped = isFile(helmignore) ? lines(helmignore) : [];
  const packed = all.filter((f) => inChart(f) && !ignored(posix(path.relative(chart, f)), dropped));
  const templates = packed.filter(
    (f) => rel(f).slice(rel(chart).length).startsWith('/templates/') && isText(f),
  );
  const chartText = packed.filter(isText);
  const scripts = all.filter(
    (f) => !inChart(f) && /(^|[\\/])(Jenkinsfile[^\\/]*|[^\\/]+\.(sh|groovy|cmd|bat))$/i.test(f),
  );
  const dockerfiles = all.filter((f) => /(^|[\\/])([\w.-]*Dockerfile[^\\/]*)$/i.test(f));

  delivery();
  size();
  addresses();
  overrides();
  jobs();
  lifecycle();
  brokers();
  return out;

  // 1. Files of the tests that never arrive in the cluster.
  function delivery() {
    const wanted = [pr.need('initSchema')];
    for (const n of pr.names())
      if (!placeholders(json(pr.caseFile(n))).length)
        wanted.push(...outputs(pr, pr.spec(n)).map((o) => pr.p(o.file)));
    const dockerignore = isFile(pr.p('.dockerignore')) ? lines(pr.p('.dockerignore')) : [];
    const used = templates.map(read).join('\n');
    const moves = [...scripts, ...dockerfiles].flatMap((f) =>
      lines(f)
        .filter((l) => !comment(l) && MOVE.test(l))
        .map((l) => ({ l, docker: dockerfiles.includes(f) })),
    );
    const lost = new Map();
    const hide = new Map();
    for (const f of uniq(wanted)) {
      const r = rel(f);
      const group = r.startsWith('..')
        ? pr.rel(f)
        : path.posix.dirname(r) === '.'
          ? r
          : path.posix.dirname(r);
      if (inChart(f)) {
        if (ignored(posix(path.relative(chart, f)), dropped)) hide.set(group, '.helmignore');
        else if (!/\.Files\b/.test(used))
          add('WARN', `${r} is in the chart, but no template reads it with .Files`);
        continue;
      }
      const copied = moves.filter(
        (m) => names(m.l, r) || (m.docker && /\b(COPY|ADD)\s+(--\S+\s+)*\.\/?\s/.test(m.l)),
      );
      if (!copied.length) lost.set(group, true);
      else if (copied.every((m) => m.docker) && ignored(r, dockerignore)) hide.set(group, '.dockerignore');
    }
    for (const [g, file] of hide)
      add('ERROR', `${g} is left out by ${file}, so it is missing in the cluster`);
    if (lost.size)
      add(
        dockerfiles.length || scripts.length ? 'WARN' : 'note',
        `nothing copies these into an image or into the chart: ${[...lost.keys()].slice(0, 8).join(', ')}. Tests in the cluster would not see them`,
      );
  }

  // 2. Kubernetes stores at most 1 MiB in one object. Helm stores the whole chart in one Secret.
  function size() {
    const content = Buffer.concat(packed.map((f) => fs.readFileSync(f)));
    const release = Math.ceil((zlib.gzipSync(content).length * 4) / 3);
    const kb = (n) => `${Math.round(n / 1024)} KB`;
    if (release > LIMIT)
      add(
        'ERROR',
        `the chart needs about ${kb(release)} as a release, the limit is 1024 KB. Move data into an image`,
      );
    else if (release > LIMIT * 0.7)
      add('WARN', `the chart needs about ${kb(release)} as a release, close to the limit of 1024 KB`);
    for (const f of templates)
      for (const doc of read(f).split(/^---\s*$/m)) {
        if (!/^\s*kind:\s*(ConfigMap|Secret)\b/m.test(doc)) continue;
        const patterns = [...doc.matchAll(/\.Files\.(?:Get|Glob|Lines)\s+"([^"]+)"/g)].map((m) =>
          globs(m[1]),
        );
        const sum = packed
          .filter((x) => patterns.some((p) => p.test(posix(path.relative(chart, x)))))
          .reduce((a, x) => a + fs.statSync(x).size, 0);
        if (sum > LIMIT)
          add('ERROR', `a ConfigMap or Secret gets ${kb(sum)} of files, the limit is 1024 KB`, rel(f));
        else if (sum > LIMIT * 0.7)
          add(
            'WARN',
            `a ConfigMap or Secret gets ${kb(sum)} of files, close to the limit of 1024 KB`,
            rel(f),
          );
      }
  }

  // 3. Addresses that work only on one machine, or that lead to a shared environment.
  function addresses() {
    const tests = pr.need('tests');
    const code = all.filter((f) => f.startsWith(tests + path.sep) && /\.(java|kt|groovy)$/.test(f));
    const config = all.filter(
      (f) =>
        !inChart(f) &&
        /[\\/]src[\\/][\w-]+[\\/]resources[\\/]/.test(f) &&
        /\.(ya?ml|properties|conf)$/i.test(f),
    );
    const flexible = /getenv|getProperty|getOrDefault|\benv\w*\(|\$\{[^}]*[:?]/;
    const local = [];
    for (const f of [...code, ...config])
      lines(f).forEach((l, i) => {
        if (/localhost|127\.0\.0\.1/.test(l) && !flexible.test(l) && !comment(l)) local.push(at(f, i));
      });
    for (const f of chartText)
      lines(f).forEach((l, i) => {
        if (
          /(url|uri|host|servers|addresses|endpoint)\w*["']?\s*[:=].*(localhost|127\.0\.0\.1)/i.test(l) &&
          !comment(l)
        )
          local.push(at(f, i));
      });
    if (local.length)
      add(
        'WARN',
        `${local.length} fixed localhost addresses. In the cluster every container has its own localhost, so read the address from the environment`,
        local.slice(0, 4).join(', '),
      );
    const own = (cfg.forbiddenHosts || []).map((x) => new RegExp(x, 'i'));
    const shared =
      /(?:https?:\/\/|jdbc:\S*@|\bhosts?\b|\burl\b|servers|addresses)\S*.*?[\w-]*\b(sit|uat|stg|staging|preprod|prod|production|dev)\d*[.-][\w-]+/i;
    const hits = [];
    for (const f of [...chartText, ...config])
      lines(f).forEach((l, i) => {
        if (comment(l) || /\b(image|repository|registry|namespace|profile)\w*["']?\s*[:=]/i.test(l)) return;
        if (own.some((r) => r.test(l)) || shared.test(l)) hits.push(at(f, i));
      });
    if (hits.length)
      add(
        'WARN',
        `${hits.length} addresses look like a shared environment. A test in the cluster must reach only its own release`,
        hits.slice(0, 6).join(', '),
      );
  }

  // 4. Addresses of the service that the chart does not replace.
  function overrides() {
    const text = chartText.map(read).join('\n');
    const keys = chartText
      .filter((f) => /\.ya?ml$/i.test(f))
      .flatMap((f) => settings(read(f).replace(/:\s*[|>][+-]?\s*$/gm, ':')).map(([k]) => k));
    const open = [];
    for (const [key, value] of pr.java.settings) {
      const address =
        /^\$\{[^}]*https?:|^https?:|^jdbc:|^\$\{[^}]*jdbc:/.test(value) ||
        /(^|[.-])(url|uri|host|hosts|addresses|bootstrap-servers|nodes)$/.test(key);
      if (!address || /^(management|springdoc|swagger|info)\b/.test(key)) continue;
      const variables = [...value.matchAll(/\$\{([A-Z][A-Z\d_]*)/g)].map((m) => m[1]);
      const upper = key.toUpperCase().replace(/[.[\]]+/g, '_');
      const relaxed = [upper.replace(/-/g, ''), upper.replace(/-/g, '_')];
      const set =
        [...variables, ...relaxed].some((v) => new RegExp(`\\b${v}\\b`).test(text)) ||
        text.includes(key) ||
        keys.some((k) => k === key || k.endsWith(`.${key}`));
      if (!set) open.push(key);
    }
    if (open.length)
      add(
        'WARN',
        `the chart does not set ${open.length} addresses of the service, so their defaults are used: ${open.slice(0, 10).join(', ')}${open.length > 10 ? ', ...' : ''}`,
      );
  }

  // 5. Jobs and settings that run tests twice or side by side on the same data.
  function jobs() {
    for (const f of templates)
      for (const doc of read(f).split(/^---\s*$/m)) {
        if (!/^\s*kind:\s*Job\b/m.test(doc)) continue;
        const get = (k) => (new RegExp(`^\\s*${k}:\\s*(.+)$`, 'm').exec(doc) || [])[1];
        const backoff = get('backoffLimit');
        if (backoff === undefined)
          add(
            'WARN',
            'the Job has no backoffLimit. Kubernetes then repeats a failed run up to 6 times, on data that the first run changed. Set backoffLimit: 0',
            rel(f),
          );
        else if (/^[1-9]/.test(backoff.trim()))
          add(
            'WARN',
            `backoffLimit is ${backoff.trim()}: a failed run is repeated on data that the first run changed. Set it to 0`,
            rel(f),
          );
        if (/OnFailure/.test(get('restartPolicy') || ''))
          add('WARN', 'restartPolicy OnFailure starts failed tests again in the same pod. Use Never', rel(f));
        if (/^[2-9]|^1\d/.test((get('parallelism') || '').trim()))
          add('WARN', 'parallelism above 1 runs several test pods on one database', rel(f));
      }
    const parallel = all.filter(
      (f) =>
        !inChart(f) &&
        ((/junit-platform\.properties$/.test(f) && /parallel\.enabled\s*=\s*true/.test(read(f))) ||
          (/pom\.xml$/.test(f) && /<parallel>\s*(?!none)\w+|<forkCount>\s*(?:[2-9]|\d+C)/.test(read(f))) ||
          (/build\.gradle(\.kts)?$/.test(f) && /maxParallelForks\s*=\s*(?!1\b)/.test(read(f)))),
    );
    if (parallel.length)
      add(
        'WARN',
        'test classes run in parallel, but they share one database and delete rows before they start. Run them one after the other',
        parallel.map(rel).join(', '),
      );
  }

  // 6. The release has to wait for its parts, and has to disappear after a failed build too.
  function lifecycle() {
    const list = scripts.map((f) => ({
      f,
      text: lines(f)
        .filter((l) => !comment(l))
        .join('\n'),
    }));
    const text = list.map((x) => x.text).join('\n');
    const installs = list.filter((x) => /\bhelm\b[^\n]*\b(install|upgrade)\b/.test(x.text));
    if (!installs.length) {
      add(
        'note',
        'no script with "helm install" in the test repository, so the start and the removal of the release are not checked',
      );
      return;
    }
    if (!/\bhelm\b[^\n]*\b(uninstall|delete)\b|kubectl\s+delete\s+(ns|namespace)\b/.test(text))
      add('WARN', 'no script removes the release', installs.map((x) => rel(x.f)).join(', '));
    else {
      const jenkins = list.filter((x) => /Jenkinsfile|\.groovy$/i.test(x.f));
      const removal = list
        .filter((x) => /\bhelm\b[^\n]*\b(uninstall|delete)\b/.test(x.text))
        .map((x) => path.basename(x.f));
      const calls = (t) =>
        /\bhelm\b[^\n]*\b(uninstall|delete)\b/.test(t) || removal.some((b) => t.includes(b));
      const safe = jenkins.some((x) => {
        const i = x.text.search(/\b(always|cleanup|finally)\s*\{/);
        return i !== -1 && calls(x.text.slice(i));
      });
      if (jenkins.length && !safe && !/\btrap\b/.test(text))
        add(
          'WARN',
          'the release is not removed in "post { always { ... } }", so a failed build may leave it in the cluster',
          jenkins.map((x) => rel(x.f)).join(', '),
        );
    }
    const waits =
      /--wait\b|--atomic\b|kubectl[^\n]*\b(wait|rollout\s+status)\b/.test(text) ||
      templates.some((f) => /initContainers:/.test(read(f)));
    if (!waits)
      add(
        'WARN',
        'nothing waits until the service, the database and the stubs are ready',
        installs.map((x) => rel(x.f)).join(', '),
      );
  }

  // 7. A service that sends messages needs a broker in the release.
  function brokers() {
    const text = chartText.map(read).join('\n');
    const kinds = uniq(
      pr.endpoints.flatMap((e) =>
        trace(pr.java, e.method).messaging.map((m) => (/^Kafka/.test(m) ? 'kafka' : 'rabbit')),
      ),
    );
    for (const k of kinds)
      if (!new RegExp(k, 'i').test(text))
        add(
          'WARN',
          `the service sends messages with ${k === 'kafka' ? 'Kafka' : 'RabbitMQ'}, but the chart does not mention it`,
        );
  }
}

const clusterCommands = {
  cluster(pr) {
    if (!pr.cfg.cluster)
      fail(`${pr.conf} has no "cluster". Add for example: "cluster": { "chart": "helm/${pr.name}" }`);
    const list = inspect(pr);
    const order = { ERROR: 0, WARN: 1, note: 2 };
    list.sort((a, b) => order[a.level] - order[b.level]);
    for (const x of list) console.log(`${x.level.padEnd(5)} ${x.text}${x.at ? ` (${x.at})` : ''}`);
    const count = (l) => list.filter((x) => x.level === l).length;
    console.log(`${pr.cfg.cluster.chart}: ${count('ERROR')} errors, ${count('WARN')} warnings`);
    console.log(`HELP ${pr.cmd('guide cluster').replace(/ -p .*/, '')}`);
    return count('ERROR') ? 1 : 0;
  },
};

module.exports = { files, ignored, globs, names, inspect, clusterCommands };
