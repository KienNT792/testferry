'use strict';
const zlib = require('zlib');
const { fail } = require('./util');

// Reads a ZIP file without other programs: on some computers neither PowerShell nor an unzip tool may run.
// Returns the files as [path, content] and the comment, in which GitHub writes the commit.
function unzip(b) {
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) fail('This is not a complete ZIP file. Download it again');
  const comment = b.toString('utf8', end + 22, end + 22 + b.readUInt16LE(end + 20));
  const files = [];
  let at = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (b.readUInt32LE(at) !== 0x02014b50) fail('The ZIP file is damaged. Download it again');
    const [flags, method] = [b.readUInt16LE(at + 8), b.readUInt16LE(at + 10)];
    const [crc, size] = [b.readUInt32LE(at + 16), b.readUInt32LE(at + 20)];
    const length = b.readUInt16LE(at + 28);
    const name = b.toString('utf8', at + 46, at + 46 + length).replace(/\\/g, '/');
    const local = b.readUInt32LE(at + 42);
    at += 46 + length + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue;
    if (/^\/|^[a-z]:|(^|\/)\.\.(\/|$)/i.test(name)) fail(`The ZIP file has an unsafe path: ${name}`);
    if (flags & 1 || ![0, 8].includes(method))
      fail(`The ZIP file uses a format that testferry cannot read: ${name}`);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const data = b.subarray(start, start + size);
    const content = method ? zlib.inflateRawSync(data) : Buffer.from(data);
    if (crc32(content) !== crc) fail(`The ZIP file is damaged at ${name}. Download it again`);
    files.push([name, content]);
  }
  return { files, comment };
}
const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(b) {
  let c = 0xffffffff;
  for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

module.exports = { unzip, crc32 };
