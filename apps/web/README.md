# WAKEFIELD web application

This Next.js application provides the WAKEFIELD research interface. Project
setup and repository-wide commands are documented in the [root README](../../README.md).

## Local development

```bash
pnpm install --frozen-lockfile
pnpm dev
```

The `/api/dataset/status` route reports local download, checksum, extraction,
and inventory status. It reads from the checkout and does not initiate network
requests.

The application expects the local dataset tree to remain outside version
control. Until a release is downloaded, verified, extracted, and audited, the
interface reports imagery and data-derived measurements as unavailable.
