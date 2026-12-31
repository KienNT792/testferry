'use strict';
const { UserError, fail } = require('./util');
const { CMD, projectNames } = require('./paths');
const { Project } = require('./project');
const { allPairs } = require('./pair');
const { TOPICS } = require('./workspace');
const { version } = require('../package.json');

const COMMANDS = {
  ...require('./setup').setupCommands,
  ...require('./workspace').workspaceCommands,
  ...require('./pair').pairCommands,
  ...require('./next').nextCommands,
  ...require('./prep').prepCommands,
  ...require('./build').buildCommands,
  ...require('./schema').schemaCommands,
  ...require('./changes').changesCommands,
  ...require('./dbquery').dbCommands,
  ...require('./guard').guardCommands,
  ...require('./explore').exploreCommands,
  ...require('./results').resultCommands,
  ...require('./cluster').clusterCommands,
  ...require('./stack').stackCommands,
  ...require('./kit').kitCommands,
  ...require('./update').updateCommands,
  ...require('./report').reportCommands,
};
// Options of each command. A trailing "=" marks an option that needs a value.
const OPTIONS = {
  init: ['global', 'guard', 'mcp='],
  reload: [],
  update: ['repo=', 'remote=', 'no-push', 'force'],
  scan: [],
  pair: ['service=', 'tests=', 'db=', 'like=', 'all', 'yes'],
  guide: [],
  guard: ['strict'],
  next: [],
  status: [],
  doctor: [],
  explore: ['openapi='],
  plan: [],
  changes: ['check'],
  prep: ['name=', 'old='],
  dbquery: ['where='],
  build: ['run', 'force'],
  gen: ['compare', 'force'],
  check: [],
  run: [],
  cluster: [],
  stack: ['like=', 'force'],
  kit: ['write', 'templates', 'force'],
  results: ['build=', 'image='],
  report: [],
  schema: ['db', 'write', 'replace', 'force'],
};
const WITHOUT_PROJECT = ['init', 'reload', 'update', 'scan', 'pair', 'guide', 'guard'];

const HELP = `testferry ${version}. Usage: ${CMD} <command> [-p <project>]

Navigate
  next [case]                  who does the next step, and how
  status                       progress of all cases
  changes [--check]            new, changed and removed endpoints of the service
  report                       traceability and completion report
  help [command]               this text, or the lines about one command
  guide <topic>                instructions: case, new, db, fail, setup, explore, cluster, stack
Workspace
  init [--global]              write the Kiro skill (--global: for all workspaces)
  init --guard[=strict]        also block writing through the database MCP server
       [--mcp <server>]        (strict: allow only the queries of dbquery)
  update [<zip or folder>]     put a downloaded version into the repository of your company, commit and push
       [--repo <folder>] [--remote <address>] [--no-push] [--force]
  reload                       bring the Kiro skill in the workspace to this version
  scan                         list the repositories of the workspace
  pair                         show the pairs of service and test repositories
  pair add [name]              enter a pair, or save all suggestions with --all
       [--service <folder>] [--tests <folder>] [--db <folder>]
  pair set <name>              change the folders of a pair (options as above)
  pair confirm [name]          check a pair and confirm it. Only a person does this
       [--yes] [--like <project>]
  pair remove <name>           forget a pair
  doctor                       check the setup of a project
  kit [--write] [--templates]  write base class, templates and Serenity settings, and add missing libraries
                               to pom.xml. --templates also replaces templates that somebody wrote
  stack [--like <branch>]      plan the Helm chart, Dockerfile, scripts and Jenkinsfile that are missing.
                               A branch or folder that has them already shows which parts are needed
  stack fill                   enter the open values. Only a person knows them
  stack set <name>=<value>     enter values without questions
  stack write [--force]        write the files into the component test repository
Work
  explore                      the whole API with its tests, and places that may hide more
       [--openapi <file>]      also compare with an OpenAPI file
  plan                         all endpoints, smallest first
  prep "POST /orders"          write the work packet and the case file
       [--name CreateOrder] [--old OldTest,OtherTest#method]
  dbquery <case> --where "T_ORDER: ID = 5"
                               masked SELECTs for the database MCP tool
  build <case> [--run]         generate the files and check them
  run <case>                   compile, then run the test twice
  check [case]                 check one case, or all
  cluster                      check the Helm chart and scripts that run the tests in Kubernetes
  results <folder>             read the result of a build: JUnit XML or a Serenity report
       [--build <number>] [--image <tag>]
  gen <case> --compare         compare the output with existing files
  schema audit                 compare the init schema with the DB repository
  schema show <name> [--db]    print one object
  schema add <a,b> [--write]   copy objects from the DB repository
  schema pull [<a,b>]          find the tables and routines that the service needs in the shared database,
       [--write] [--replace]   with everything they depend on, and write them as files. Reads structure only

-p can be left out when there is only one project.
Exit codes: 0 success, 1 problems found, 2 wrong use or blocked, 3 a bug in testferry.`;

// Splits the command line. Unknown options are an error, so that a typo is never ignored.
function parse(argv) {
  const [command, ...rest] = argv[0] && argv[0].startsWith('-') ? [undefined, ...argv] : argv;
  const allowed = [...(OPTIONS[command] || []), 'p=', 'project=', 'help', 'version'];
  const options = {};
  const args = [];
  for (let i = 0; i < rest.length; i++) {
    const m = /^(?:--([a-z][\w-]*)|-([a-z]))(?:=([\s\S]*))?$/.exec(rest[i]);
    if (!m) {
      args.push(rest[i]);
      continue;
    }
    const name = m[1] || m[2];
    const needsValue = allowed.includes(`${name}=`);
    if (!needsValue && !allowed.includes(name))
      fail(`Unknown option ${rest[i]}${command ? ` for "${command}"` : ''}. See: ${CMD} --help`);
    if (m[3] !== undefined) options[name] = m[3];
    else if (!needsValue) options[name] = true;
    else if (rest[i + 1] === undefined || /^--?[a-z]/.test(rest[i + 1])) fail(`${rest[i]} needs a value`);
    else options[name] = rest[++i];
  }
  return { command, args, options };
}

// The lines about one command, or everything when the word is not a command.
function helpFor(word) {
  const out = [];
  let inside = false;
  for (const line of HELP.split('\n')) {
    if (/^ {2}\S/.test(line)) inside = line.trim().split(' ')[0] === word;
    else if (!/^ {3}/.test(line)) inside = false;
    if (inside) out.push(line);
  }
  if (!out.length) return HELP;
  const topic = TOPICS.includes(word) ? [`More: ${CMD} guide ${word}`] : [];
  return [`Usage: ${CMD} <command> [-p <project>]`, ...out, ...topic, `All commands: ${CMD} help`].join('\n');
}
// Words that people and agents try first.
const MEANT = {
  add: 'pair add',
  map: 'pair',
  list: 'explore',
  convert: 'prep',
  migrate: 'prep',
  generate: 'build',
  test: 'run',
  verify: 'check',
  start: 'next',
  upgrade: 'update',
  sync: 'update',
  helm: 'stack',
  jenkins: 'stack',
  scaffold: 'stack',
};
function unknown(word) {
  const near = Object.keys(COMMANDS).find(
    (c) => c !== 'guard' && word.length > 2 && (c.startsWith(word) || word.startsWith(c)),
  );
  const meant = Object.prototype.hasOwnProperty.call(MEANT, word) ? MEANT[word] : near;
  const names = Object.keys(COMMANDS).filter((c) => c !== 'guard');
  return `Unknown command: ${word}.${meant ? ` Did you mean "${meant}"?` : ''}\nCommands: ${names.join(', ')}\nDetails: ${CMD} help <command>`;
}

function dispatch(argv) {
  if (/^(help|-h|-\?|\/\?)$/i.test(argv[0] || '')) {
    // Without a project or a workspace, so that help works at any time.
    if (argv[1] && !argv[1].startsWith('-') && !COMMANDS[argv[1]] && TOPICS.includes(argv[1]))
      return COMMANDS.guide(null, [argv[1]], {}) || 0;
    console.log(helpFor(argv[1]));
    return 0;
  }
  if (argv[0] === 'version') argv = ['--version'];
  const known = (c) => Object.prototype.hasOwnProperty.call(COMMANDS, c);
  if (argv[0] && !argv[0].startsWith('-') && !known(argv[0])) {
    return fail(unknown(argv[0]));
  }
  const { command, args, options } = parse(argv);
  if (options.version) {
    console.log(version);
    return 0;
  }
  if (!command || options.help) {
    console.log(command ? helpFor(command) : HELP);
    return 0;
  }
  if (WITHOUT_PROJECT.includes(command)) return COMMANDS[command](null, args, options) || 0;
  const names = projectNames();
  const name = options.p || options.project || (names.length === 1 ? names[0] : null);
  if (!name && command !== 'next')
    fail(
      !names.length && Object.keys(allPairs()).length
        ? `No pair is confirmed yet. A person runs: ${CMD} pair confirm`
        : names.length
          ? `Add -p <project>. Projects: ${names.join(', ')}`
          : `No project yet. Run: ${CMD} pair`,
    );
  const project = name ? new Project(name) : null;
  if (project && !project.confirmed && command !== 'next')
    fail(`The pair ${name} is not confirmed. A person runs: ${CMD} pair confirm ${name}`);
  return COMMANDS[command](project, args, options) || 0;
}

async function main(argv) {
  try {
    return (await dispatch(argv)) || 0;
  } catch (e) {
    if (!(e instanceof UserError)) {
      // A mistake in testferry itself. Say where, so that it can be reported without internal data.
      const at = (e.stack || '').split('\n').filter((l) => /[\\/]src[\\/]\w[\w-]*\.js:/.test(l));
      console.error(`testferry ${version} failed: ${e.message}`);
      for (const l of at.slice(0, 4))
        console.error(`  ${l.trim().replace(/\(?(?:file:\/\/)?[^()]*[\\/](src[\\/][^()]*)\)?/, '$1')}`);
      console.error(
        'This is a bug in testferry. Report these lines: https://github.com/KienNT792/testferry/issues',
      );
      return 3;
    }
    console.error(`testferry: ${e.message}`);
    return 2;
  }
}

module.exports = { COMMANDS, OPTIONS, HELP, helpFor, parse, main };
