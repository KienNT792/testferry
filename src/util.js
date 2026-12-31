'use strict';
const fs = require('fs');
const path = require('path');

const PLACEHOLDER = '?';
const posix = (p) => p.split(path.sep).join('/');
const read = (f) =>
  fs
    .readFileSync(f, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n');
const isFile = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};
const isDir = (f) => {
  try {
    return fs.statSync(f).isDirectory();
  } catch {
    return false;
  }
};
const uniq = (a) => [...new Set(a)];
const lineOf = (text, i) => {
  let n = 1;
  for (let k = text.indexOf('\n'); k !== -1 && k < i; k = text.indexOf('\n', k + 1)) n++;
  return n;
};
class UserError extends Error {}
const fail = (m) => {
  throw new UserError(m);
};
function write(f, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
}

function walk(dir, exts, out = [], skip = /^(\.git|\.idea|\.kiro|target|build|out|node_modules|bin)$/) {
  let list;
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  list.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip.test(e.name)) walk(p, exts, out, skip);
    } else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

module.exports = {
  PLACEHOLDER,
  posix,
  read,
  isFile,
  isDir,
  uniq,
  lineOf,
  UserError,
  fail,
  write,
  walk,
};
