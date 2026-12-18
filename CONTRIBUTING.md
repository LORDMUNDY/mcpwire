```text
contributing

> setup
  node 22 or newer. no dependencies to install.

  npm test            run the test suite
  npm run coverage    tests with a 95% line coverage gate
  npm run example     inspect the example notes server
  npm run interop     check against the official mcp sdk

> rules
  - zero runtime dependencies
  - follow the mcp specification; cite the section in the pull
    request when behaviour depends on it
  - every behaviour change comes with a test
  - public api changes update src/index.d.ts and the readme
  - commits follow conventional commits: feat, fix, docs, test,
    build, ci, chore

> pull requests
  open an issue first for anything larger than a fix, so the
  design can be agreed before the code is written.
```
