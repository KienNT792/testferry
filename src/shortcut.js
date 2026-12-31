'use strict';
const fs = require('fs');
const path = require('path');
const { posix, isDir, isFile, read } = require('./util');
const { WS, BIN, SHORTCUT, isInstalled, isShortcut } = require('./paths');

// The short command "tf" in the workspace: tf.cmd for the Windows command prompt, tf for bash and Git Bash.
// Both find testferry from their own folder, so the workspace can move.
function texts(bin = BIN, ws = WS) {
  const rel = path.relative(ws, bin);
  const far = path.isAbsolute(rel);
  // A batch file has no reliable encoding for other characters.
  if (/[^\x20-\x7e]/.test(rel)) return null;
  const sh = posix(rel).replace(/["$`\\]/g, '\\$&');
  return {
    // One line on purpose: "update" may replace testferry while this file runs.
    cmd: `@node "${far ? '' : '%~dp0'}${rel.replace(/\//g, '\\').replace(/%/g, '%%')}" %*\r\n`,
    sh: `#!/bin/sh\nexec node "${far ? '' : '$(dirname "$0")/'}${sh}" "$@"\n`,
  };
}
// One that somebody wrote by hand may look different. It stays as long as it starts this testferry.
const leadsHere = (text) => posix(text).includes(posix(path.relative(WS, BIN)));

// Writes what is missing or leads to another place, and never replaces a file of somebody else.
function writeShortcut(log = console.log, windows = process.platform === 'win32') {
  if (isInstalled(process.argv[1] || '')) return;
  const t = texts();
  if (!t) return log('WARN    no short command "tf": the path to testferry has special characters');
  for (const [name, text] of [...(windows ? [[`${SHORTCUT}.cmd`, t.cmd]] : []), [SHORTCUT, t.sh]]) {
    const f = path.join(WS, name);
    if (isDir(f) || (isFile(f) && !isShortcut(f))) {
      log(`WARN    ${f} is not from testferry, so it stays. The short command "tf" is not available`);
      continue;
    }
    if (isFile(f) && leadsHere(read(f))) continue;
    fs.writeFileSync(f, text, { mode: 0o755 });
    log(`write   ${f}`);
  }
}

module.exports = { texts, writeShortcut };
