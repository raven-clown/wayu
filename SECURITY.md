# Security

Please do not open a public issue for a security problem.

Report it in private on GitHub: [report a vulnerability](https://github.com/raven-clown/wayux/security/advisories/new). You get a first answer within 2 days.

Tell us the version, the runtime and a small piece of code that shows the problem. We fix the newest minor version. See [docs/VERSIONS.md](docs/VERSIONS.md) for which versions get fixes.

## Disclosure

1. We confirm the problem and agree on a fix date with you, within 7 days.
2. We release the fix within 30 days of the report, sooner when it is easy to exploit.
3. We publish the advisory when the fix is out, with credit to you if you want it.

Please keep the problem private until the advisory is out, or for 90 days after your report, whichever comes first.

## Checking a release

Each GitHub release has `checksums.txt` and `<file>.sigstore.json`, a signed statement of the workflow that built the file:

```sh
gh attestation verify wayux-0.1.2.tgz --repo raven-clown/wayux
```

## For maintainers

1. Publish the GitHub release with the fix, so users can update first.
2. Publish the advisory, with the new version as patched.
3. Run the `notes` job of that release's Release workflow again. The notes then list the advisory.

GitHub allows a re-run for 30 days. After that, write the notes on your own machine:

```sh
GITHUB_TOKEN=... GITHUB_REPOSITORY=raven-clown/wayux node scripts/release-notes.ts v0.1.1 > notes.md
gh release edit v0.1.1 --notes-file notes.md
```
