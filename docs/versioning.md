# Versions and releases

## Version numbers

sgrinder follows [Semantic Versioning](https://semver.org). The version is `MAJOR.MINOR.PATCH`, and there is one version for the whole project. It is set in one place, `workspace.package.version` in the root `Cargo.toml`.

| Change | Before 1.0 | From 1.0 |
|---|---|---|
| Something that can break an existing setup | MINOR (0.1.0 to 0.2.0) | MAJOR |
| A new feature that breaks nothing | MINOR | MINOR |
| A bug fix | PATCH (0.1.0 to 0.1.1) | PATCH |

### What counts as breaking

A change is breaking if one of these stops working or changes its meaning:

- Lua scripts: `options`, `http`, `check`, `data`, `env` and the other script functions
- commands, flags, environment variables and exit codes
- the JSON report from `--out`
- reading data that an older controller saved
- the definition of a reported number, such as what counts as an error

The controller's HTTP API is used by the web UI and may change in any release before 1.0. The Rust crates are internal and make no promise.

A fix that makes a wrong number correct is a bug fix, but the changelog must say so, because results before and after it cannot be compared.

## Controller and agents

A controller only accepts agents that use the same protocol number, `PROTOCOL_VERSION` in `crates/controller/src/protocol.rs`. Raise it when the messages between them change in an incompatible way.

When a release changes this number, the controller and all agents must be upgraded together. The changelog must mark that as **Breaking:**. Running the same version everywhere is always the safe choice.

## Making a release

For maintainers:

1. In a pull request, set the new version in `Cargo.toml`, run `cargo build` to update `Cargo.lock`, refresh the list of known flaws with `cargo run -p sgrinder-controller --example update_known_flaws`, and rename "Unreleased" in `CHANGELOG.md` to the version and date. Add a new, empty "Unreleased" above it.
2. Merge it and wait until CI passes on `main`.
3. Tag that commit with `v` and the version, such as `v0.1.0`, and push the tag. The release workflow stops if the tag and `Cargo.toml` differ.
4. The workflow builds the archives and a **draft** release. It also pushes the image `ghcr.io/seongmincho33/sgrinder`, tagged with the version and `latest`. The image is pushed right away, before the draft is published.
5. Check the draft, copy in the changelog section, and publish it.

Never move or reuse a tag. If a release is broken, release a new patch version.
