# Security

## Report a problem

Please use [private vulnerability reporting](https://github.com/KienNT792/testferry/security/advisories/new) and not a
public issue. Do not include real data, names or credentials.

If that page is not available, open an issue that only asks for a private contact, without any details.

Only the latest version gets fixes.

## What testferry does

- It reads and writes files in the workspace. `init --global` also writes to `.kiro` in the home folder.
- It opens no network connection and collects nothing.
- `run` executes the commands in `config.json` in a shell. Review this file like code, above all when it comes from
  somebody else.
- It connects to no database. See [Database access](docs/database.md) for masking, the hook and their limits.
