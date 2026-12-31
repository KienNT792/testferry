// Runs in the Mountebank container. Joins all stub files into one configuration, because Mountebank allows only
// one imposter for each port. A file may hold { "imposters": [] }, one imposter, or one stub or a list of stubs.
const fs = require('fs');
const path = require('path');

const [dir, defaultPort] = process.argv.slice(2);
const files = (d) =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]))
    .filter((f) => /\.json$/i.test(f));
const ports = new Map();
for (const f of files(dir)) {
  const content = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  for (const x of content.imposters || [].concat(content)) {
    const imposter = x.port || x.stubs ? x : { stubs: [x] };
    const port = Number(imposter.port || defaultPort);
    const known = ports.get(port);
    if (known) known.stubs.push(...(imposter.stubs || []));
    else ports.set(port, { protocol: 'http', ...imposter, port, stubs: [...(imposter.stubs || [])] });
  }
}
if (!ports.size) ports.set(Number(defaultPort), { protocol: 'http', port: Number(defaultPort), stubs: [] });
console.log(JSON.stringify({ imposters: [...ports.values()] }, null, 2));
