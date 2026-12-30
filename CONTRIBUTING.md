# Contributing

Thank you for helping. For a larger change, please open an issue first.

## Set up

Development needs Node.js 22 or newer. The program itself runs with Node.js 18.

```sh
npm ci
npm run verify
```

## Rules

- **Invented data only.** Never put company names, table names, URLs, logs or data of a real system into code, tests,
  issues or pull requests.
- **No dependency at run time.** Packages for development are fine.
- **Tests first.** A fix starts with a test that fails. A new behaviour gets a requirement in
  [docs/testing.md](docs/testing.md) and a test that names it.
- **Windows counts.** Use `path`, accept `\r\n`, and avoid shell features.
- **Clear messages.** An error says what is wrong and what to do. Use `fail()` for mistakes of the user.
- **Changed output of the example** is a change for users. Run `build OrderCreate` and `report` in
  `examples/orders-workspace`, and explain the difference in the pull request.

## Commits and pull requests

Write commit messages in the imperative, for example "Find mappings on interfaces". Add a line to
[CHANGELOG.md](CHANGELOG.md) under "Unreleased" when users notice the change. The CI must be green.
