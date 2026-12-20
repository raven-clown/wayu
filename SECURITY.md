# Security

Please do not open a public issue for a security problem.

Report it in private on GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. You get a first answer within 2 days.

Tell us the version, the runtime and a small piece of code that shows the problem. We fix the newest minor version. See [docs/VERSIONS.md](docs/VERSIONS.md) for which versions get fixes.

## For maintainers

1. Publish the GitHub release with the fix, so users can update first.
2. Publish the advisory, with the new version as patched.
3. Run the `notes` job of that release's Release workflow again. The notes then list the advisory.

GitHub allows a re-run for 30 days. After that, write the notes on your own machine:

```sh
GITHUB_TOKEN=... GITHUB_REPOSITORY=raven-clown/wayux node scripts/release-notes.ts v0.1.1 > notes.md
gh release edit v0.1.1 --notes-file notes.md
```
