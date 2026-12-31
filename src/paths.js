'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { posix, isDir, isFile, read } = require('./util');

// Folder of the tool itself.
const HOME = path.dirname(__dirname);
// Data of the user's projects. It lies in the workspace, never inside the tool, so that an update of the
// tool cannot overwrite it and it cannot be committed to the repository of the tool by accident.
const DATA = 'testferry-projects';

// True when the command was installed with npm and is not a copy that lies in the workspace.
const isInstalled = (script) =>
  /[\\/]node_modules[\\/]/.test(script) || !/\.js$/.test(path.basename(script || 'x.js'));

function findWorkspace({
  env = process.env,
  cwd = process.cwd(),
  script = process.argv[1] || '',
  home = HOME,
} = {}) {
  if (env.TESTFERRY_WORKSPACE) return path.resolve(env.TESTFERRY_WORKSPACE);
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (isDir(path.join(d, DATA))) return d;
    if (path.dirname(d) === d) break;
  }
  if (isInstalled(script)) return path.resolve(cwd);
  // The tool may lie deeper, for example in scripts/testferry. The .kiro folder marks the workspace, except
  // the one in the home folder, which holds the settings of the user.
  for (let d = path.dirname(home); path.dirname(d) !== d; d = path.dirname(d))
    if (d !== os.homedir() && isDir(path.join(d, '.kiro'))) return d;
  return path.dirname(home);
}

const WS = findWorkspace();
const PROJECTS = path.join(WS, DATA);
const BIN = path.join(HOME, 'bin', 'testferry.js');

// The short command that "init" writes into the workspace.
const SHORTCUT = 'tf';
const isShortcut = (f) => isFile(f) && /testferry\.js/.test(read(f));

// The command as the user has to type it, with the workspace as the current folder. Only the Windows command prompt
// looks for a command in the current folder. "bash" is Git Bash on Windows.
function commandLine(
  script = process.argv[1] || '',
  { ws = WS, windows = process.platform === 'win32', bash = Boolean(process.env.MSYSTEM) } = {},
) {
  if (isInstalled(script)) return 'testferry';
  const prompt = windows && !bash;
  if (isShortcut(path.join(ws, prompt ? `${SHORTCUT}.cmd` : SHORTCUT)))
    return prompt ? SHORTCUT : `./${SHORTCUT}`;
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
  SHORTCUT,
  isInstalled,
  isShortcut,
  findWorkspace,
  commandLine,
  projectNames,
};
