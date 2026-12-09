# Releasing MaverNote

MaverNote aims to publish a release about once a month, or sooner when an important fix lands. Releases use [Semantic Versioning](https://semver.org/).

- **Patch** (`1.0.1`): bug and security fixes only.
- **Minor** (`1.1.0`): new features that keep existing installations working without manual steps.
- **Major** (`2.0.0`): changes that need action from people who self-host, such as a new required setting.

## Make a release

You need write access to the repository and the [GitHub CLI](https://cli.github.com/).

1. Make sure `main` builds. Run the frontend and backend checks in [CONTRIBUTING.md](CONTRIBUTING.md).
2. In [CHANGELOG.md](CHANGELOG.md), move the entries under **Unreleased** into a new section for the version, with today's date, and update the comparison links at the bottom. Merge that change into `main`.
3. Tag `main` and publish the release. GitHub adds the merged pull requests to the notes, grouped by label as set in [.github/release.yml](.github/release.yml).

   ```sh
   git switch main
   git pull --ff-only
   git tag -a v1.1.0 -m "MaverNote 1.1.0"
   git push origin v1.1.0
   gh release create v1.1.0 --verify-tag --generate-notes --title "MaverNote 1.1.0"
   ```

4. Edit the release on GitHub and paste the version's CHANGELOG section above the generated notes. Call out any upgrade steps.

## Label pull requests

Release notes are grouped by these labels. Add one to each pull request before merging.

| Label | Section |
| --- | --- |
| `enhancement` | New features |
| `bug` | Bug fixes |
| `security` | Security |
| `documentation` | Documentation |
