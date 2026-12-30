'use strict';
const fs = require('fs');
const path = require('path');
const { posix, isDir, isFile } = require('./util');

// Folder of the tool itself.
const HOME = path.dirname(__dirname);
// Data of the user's projects. It lies in the workspace, never inside the tool, so that an update of the
// tool cannot overwrite it and it cannot be committed to the repository of the tool by accident.
const DATA = 'testferry-projects';

// True when the command was installed with npm and is not a copy that lies in the workspace.
const isInstalled = (script) =>
  /[\\/]node_modules[\\/]/.test(script) || !/\.js$/.test(path.basename(script || 'x.js'));

function findWorkspace({ env = process.env, cwd = process.cwd(), script = process.argv[1] || '' } = {}) {
  if (env.TESTFERRY_WORKSPACE) return path.resolve(env.TESTFERRY_WORKSPACE);
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (isDir(path.join(d, DATA))) return d;
    if (path.dirname(d) === d) break;
  }
  return isInstalled(script) ? path.resolve(cwd) : path.dirname(HOME);
}

const WS = findWorkspace();
const PROJECTS = path.join(WS, DATA);
const BIN = path.join(HOME, 'bin', 'testferry.js');

// The command as the user has to type it, with the workspace as the current folder.
function commandLine(script = process.argv[1] || '') {
  if (isInstalled(script)) return 'testferry';
  const file = posix(path.relative(WS, BIN));
  return `node ${/\s/.test(file) ? `"${file}"` : file}`;
}
const CMD = commandLine();

function projectNames() {
  try {
    return fs
      .readdirSync(PROJECTS)
      .filter((n) => isFile(path.join(PROJECTS, n, 'config.json')))
      .sort();
  } catch {
    return [];
  }
}

module.exports = {
  HOME,
  DATA,
  WS,
  PROJECTS,
  BIN,
  CMD,
  isInstalled,
  findWorkspace,
  commandLine,
  projectNames,
};
