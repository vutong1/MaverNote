# Security policy

## Report a vulnerability

Do not report security vulnerabilities in public issues, discussions or pull requests.

Report them privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**, or use [this link](https://github.com/vutong1/MaverNote/security/advisories/new). Include the affected version or commit, the steps to reproduce, and the impact you expect.

The maintainers aim to acknowledge a report within 7 days and to keep you informed while a fix is prepared. Once a fix is released, the advisory is published with credit to you unless you prefer to stay anonymous.

## Supported versions

Security fixes go into the latest release and the `main` branch. If you self-host MaverNote, update to the latest release to receive them.

## Keep your installation safe

- Set a strong, unique `JWT_SECRET` and `POSTGRES_PASSWORD`, as described in the README.
- Register the first account, which becomes the administrator, before exposing a new server to other people.
- Serve MaverNote over HTTPS in production.
