'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { read, isFile, fail, write } = require('./util');
const { WS, PROJECTS, commandLine } = require('./paths');
const { writeShortcut } = require('./shortcut');
const { scan } = require('./repos');
const { mcpServers } = require('./dbquery');
const { HOOK, hookFile, hookSettings } = require('./guard');

const GUIDES = path.join(__dirname, 'guides');
const TOPICS = ['case', 'new', 'db', 'fail', 'setup', 'explore', 'cluster', 'stack'];
const guide = (name) =>
  read(path.join(GUIDES, `${name}.md`))
    // The same text in each terminal, because the skill is compared with it.
    .replace(/\{CMD\}/g, () => commandLine(undefined, { bash: false }))
    .replace(/\{WS\}/g, () => WS);

// Copies of the skill in the workspace and in the home folder. They belong to one version of testferry.
const SKILL = '.kiro/skills/testferry/SKILL.md';
const skills = () => [WS, os.homedir()].map((d) => path.join(d, SKILL)).filter(isFile);
const oldSkills = () => skills().filter((f) => read(f) !== guide('skill'));

const workspaceCommands = {
  // Brings the copies in the workspace to this version, for example after an update or a "git pull".
  reload() {
    // Only a folder that is in use for testferry gets the short command.
    if (fs.existsSync(PROJECTS) || isFile(path.join(WS, SKILL))) writeShortcut();
    const old = oldSkills();
    for (const f of old) {
      write(f, guide('skill'));
      console.log(`reload  ${f}`);
    }
    let hooks = 0;
    for (const f of [WS, os.homedir()].map((d) => path.join(d, '.kiro', HOOK)).filter(isFile)) {
      const s = hookSettings(read(f));
      const text = s && hookFile(s.servers, s.strict);
      if (!text || text === read(f)) continue;
      write(f, text);
      hooks++;
      console.log(`reload  ${f}`);
    }
    if (old.length || hooks)
      console.log('reload  start a new Kiro session, so that it reads the new instructions');
    else if (skills().length) console.log('reload  the instructions for Kiro are up to date');
    else console.log(`reload  no instructions for Kiro yet. Run in the workspace: ${commandLine()} init`);
  },
  init(pr, args, opt) {
    const base = opt.global ? os.homedir() : WS;
    const f = path.join(base, SKILL);
    writeShortcut();
    write(f, guide('skill'));
    console.log(`write   ${f}`);
    if (opt.guard) {
      const s = typeof opt.mcp === 'string' ? opt.mcp.split(',') : mcpServers().map((x) => x.name);
      if (!s.length) fail('No database MCP server found. Name it with --mcp <server>');
      const h = path.join(base, '.kiro', HOOK);
      write(h, hookFile(s, opt.guard === 'strict'));
      console.log(
        `write   ${h}\n        blocks ${opt.guard === 'strict' ? 'everything except testferry queries' : 'everything except reading'} for: ${s.join(', ')}`,
      );
    }
    fs.mkdirSync(PROJECTS, { recursive: true });
    const ignore = path.join(PROJECTS, '.gitignore');
    if (!isFile(ignore)) write(ignore, '*/work/\n');
    console.log(`Workspace: ${WS}\nRun: ${commandLine()} pair`);
  },
  scan() {
    const repos = scan();
    if (!repos.length) fail(`No repositories in ${WS}`);
    for (const r of repos)
      console.log(
        `${(r.kind === 'test' ? 'tests' : r.kind).padEnd(8)} ${r.path} (${r.java} java, ${r.sql.length} sql)`,
      );
    console.log(`\nRUN  ${commandLine()} pair`);
  },
  guide(pr, args) {
    const topic = (args[0] || '').toLowerCase();
    if (!TOPICS.includes(topic)) fail(`Topics: ${TOPICS.join(', ')}`);
    console.log(guide(topic));
  },
};
module.exports = { TOPICS, oldSkills, workspaceCommands };
