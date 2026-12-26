# Contributing to sgrinder

Anyone is welcome to help, from anywhere and at any level of experience. You do not need permission to start, and a one-line fix is as welcome as a feature.

- **Not a programmer?** Bug reports, corrected translations and clearer documentation all help.
- **Any language is fine** for issues and pull request discussions. English reaches the most people, so use it if you can. Machine translation is fine.
- Please follow the [code of conduct](CODE_OF_CONDUCT.md).
- Found a security problem? Do not open an issue. See [SECURITY.md](SECURITY.md).

## Pick something to do

| You want to | Do this |
|---|---|
| Fix a typo, a translation or a small bug | Open a pull request directly |
| Report a bug or a wrong number | [Open an issue](https://github.com/seongmincho33/sgrinder/issues/new/choose) |
| Add a feature, or change how something works | Open an issue first, so you do not spend time on something that may not be merged |
| Find an idea | Look at the [open issues](https://github.com/seongmincho33/sgrinder/issues), or at the "Not available yet" list in the [README](README.md#status) |

## Set up

You need:

- the current stable [Rust toolchain](https://rustup.rs) and a C compiler
- Node.js 22, only for the web UI
- Docker with Compose, only to build the image

Development is done on Linux and macOS. Windows is not tested. WSL 2 is likely to be the easiest way there.

```bash
# Fork the repository on GitHub, then:
git clone https://github.com/<your-name>/sgrinder.git
cd sgrinder
cargo build
```

### Work on the engine, controller or command line

```bash
cargo run -- target                           # terminal 1: a practice server on port 8080
cargo run -- run examples/basic.lua -u 5 -d 5s   # terminal 2: a short test against it
```

Use `cargo build --release` for anything you measure. Debug builds are much slower.

### Work on the web UI

```bash
cd web
npm ci
npm run dev          # runs on simulated data in the browser, no Rust needed
```

To use a real controller instead, run `cargo run -- serve` and `cargo run -- agent` in two terminals, then `npm run dev:engine` in `web`.

The [guide](docs/guide.md#code-layout) shows where things are in the code.

## Before you open a pull request

Run the checks for the part you changed. CI runs the same ones.

```bash
# Rust
cargo fmt --all --check
cargo clippy --all-targets -- -D warnings
cargo test --all

# Web UI, inside web/
npm run lint
npm run lint:fsd
npm test
npm run build
```

Then push a branch to your fork and open a pull request against `main`. If it is your first one here, a maintainer may have to start CI for you.

## What we look for

- **Correct numbers come first.** Accuracy matters more than speed. A change to how requests, errors or latency are counted needs a test that compares the result with a known value.
- **Show performance claims.** Include the command, the machine and the numbers before and after.
- **Never send load without a person's approval.** The AI assistant, MCP and nearby-server discovery must keep asking first.
- **Test what you change.** A bug fix should come with a test that failed before it.
- **One topic for each pull request.** Small ones are reviewed sooner.
- **Write in English** for code, comments, commit messages and pull request titles. Older code still has some Korean comments, and translating the ones you touch is welcome.
- **Say what users will notice.** Add a line under "Unreleased" in [CHANGELOG.md](CHANGELOG.md) if they will.

AI tools are fine to use. Read and test what they produce, because you are the one answering for the change.

## Text and translations

The web UI comes in 8 languages. English is the source, in `web/src/shared/i18n/locales/en`.

- **Fix a translation:** edit the file for that language in `web/src/shared/i18n/locales/<language>/`. Corrections from native speakers are especially welcome, because the current translations have not been reviewed by any.
- **Add or change UI text:** change English first, then the other 7 languages. The type check fails if one is missing. If you do not speak a language, use machine translation and say so in the pull request.
- **Change a message the controller sends:** update `locales/en/server.ts` as well. A test catches mismatches.
- **Add a language:** create `locales/<code>/` and add it to `LANGUAGES` and `LOADERS` in `web/src/shared/i18n/locale.ts`. `npm test` checks placeholders and links.
- **README:** translations are in `docs/readme/`.

Keep `{name}` placeholders and `[[term]]` links as they are.

## After you open it

A maintainer reviews it, may ask for changes, and merges it. sgrinder is maintained in spare time, so a reply can take a while. A polite reminder on the pull request is welcome.

Versions and releases are explained in [docs/versioning.md](docs/versioning.md).

## License

sgrinder uses the [Apache License 2.0](LICENSE). By contributing, you agree that your contribution is under the same license. There is no separate agreement to sign.
