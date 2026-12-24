# CrewCut editor downloads

## How editors get the files

Each editor integration ships as its own package because Adobe, DaVinci Resolve, and Final Cut Pro use different extension systems.

1. Build and check the integration in its target editor.
2. Create the platform package and sign it where the platform requires signing.
3. Publish a versioned GitHub Release with the installer, a short install guide, and a SHA-256 checksum for each file.
4. Add the release link and tested host versions to [crewcut.in/downloads](https://crewcut.in/downloads).
5. Keep the workspace integrations settings (`/workspace#integrations`), personal account page (`/account`), and help guide pointed at that same download page.

The website should only show a download button after a real installer has been published. A source ZIP or unsigned archive is not an installer.

## Current state

| Editor | Package we need to publish | Availability |
| --- | --- | --- |
| Premiere Pro and After Effects | Adobe `.zxp` | Development preview `v1.0.6-dev.1` is published as a self-signed, untested prerelease. No production-signed release is available. |
| DaVinci Resolve | Resolve Studio Workflow Integration script package | Development preview `v0.1.1-dev.1` is published as an untested Windows ZIP. No Resolve version range is certified. |
| Final Cut Pro | Signed and notarized macOS container app, distributed in a `.dmg` or installer | Not implemented. It needs an Apple Workflow Extension built and tested on macOS. |

Current editor and operating-system listings are tracked in [EDITOR_INTEGRATION_SUPPORT.md](EDITOR_INTEGRATION_SUPPORT.md). They are vendor version listings, not CrewCut compatibility claims. CrewCut should publish a support range only after the matching install and smoke tests pass.

## Adobe package safety

Run `scripts/package-zxp.ps1` with the approved Adobe signing tool and distribution certificate to make the production `.zxp`. The script fails if the signing tool or certificate is missing instead of producing an unsigned ZIP that looks installable. `-SelfSigned` makes a clearly named development package; it is not listed on the consumer downloads page.

Before publishing an Adobe package, verify that it installs and opens in supported Premiere Pro and After Effects versions, then verify account linking, upload, review-link creation, comments, playhead seek, and marker sync in each host.

## Support policy

Do not promise “all versions.” List the editor versions and operating systems that have passed CrewCut's install and core-workflow checks. Re-run the checks when a major editor release arrives before adding it to the public range.
