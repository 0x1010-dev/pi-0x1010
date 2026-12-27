# Releasing

Personal tool, but released like a small package: one version, one tag,
recorded history. No npm publish — Pi installs from git
(`pi install git:github.com/0x1010-dev/pi-0x1010`), so a release is a
version bump + annotated tag on `main`.

## Versioning

Single version in root `package.json`, shared by all extensions (they ship
together; per-extension versions would be noise). Semver, 0.x while Pi's
extension API is still settling:

| Bump | When |
|---|---|
| patch | bug fixes, docs, CI, refactors with no behavior change |
| minor | new extension, new feature, new config knob, new tool/command |
| major | breaking: tool/hook/config renamed or removed, manifest shape change |

Untagged work in `package.json` is the *next* release; don't bump the version
until cutting it, so the tree always says what the next tag will be.

## Cutting a release

1. `npm run check` green (typecheck + tests + format:check).
2. Add a `CHANGELOG.md` entry under the version heading (dates, not
   "unreleased" — write it at release time).
3. `git tag -a vX.Y.Z -m "vX.Y.Z"` (annotated; plain tags are easy to lose).
4. Push `main` and the tag: `git push origin main vX.Y.Z`.
5. Verify: `pi install git:github.com/0x1010-dev/pi-0x1010` in a clean
   profile, enable one extension, `/reload`.

Never commit or tag without explicit approval — the author reviews the
final tree first.

## Extension status labels (root README)

- **stable** — used daily, tests cover the core, breaking changes need a
  major bump.
- **implemented** — works, acceptance on a real device / live server still
  pending.
- **experimental** — API or design may change in a minor bump.
