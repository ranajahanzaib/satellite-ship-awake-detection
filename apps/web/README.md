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

## Workspace navigation

Use the navigation button in the breadcrumb bar to collapse the desktop
sidebar or open the tablet and mobile drawer. Search all workspace names with
Command/Ctrl K or `/`. Use the arrow keys and Enter to select a result, and
Escape to dismiss dialogs.

The `B` key toggles navigation. Press `G` followed by `O`, `S`, `D`, or
`W` to open Overview, SAR Workstation, Dataset Explorer, or Wake Geometry.
The `+` and `-` keys adjust zoom. Shortcuts are inactive while editing fields.

The URL records the workspace, scene path, zoom, pan, contrast, and layer
visibility. Copy it to share the current view with another local installation
that has the same scene available. Browser Back and Forward restore workspace
navigation. On phones, display settings are available in the bottom sheet.
Touch gestures on an available image support dragging and pinch zoom.

Transitions respect the system's reduced-motion preference. Run the URL state
tests with `pnpm test`.

## Wake Geometry Lab

The [lab guide](../../docs/wake-geometry-lab.md) describes local annotation
bundles, coordinate conventions, and profile interpretation.

## SAR Workstation

The [workstation guide](../../docs/sar-workstation.md) covers raster controls,
comparison modes, and the local layer bundle format.
