# Editor integration support: Resolve and Final Cut Pro

**Checked 23 December 2026.** Version numbers and operating-system requirements below are current vendor listings on that date; recheck them before each release.

## Recommendation

Adding both editors is feasible, but promising "all versions" is not. Resolve and Final Cut Pro change on different release schedules, and neither vendor publishes a compatibility guarantee covering every historical and future host release. Publish a tested support range and update it as builds pass the host matrix.

| Editor | Supported integration route | Current host listed | Main restriction |
| --- | --- | --- | --- |
| DaVinci Resolve | Workflow Integration script (Python/UIManager), using Resolve's scripting API | Resolve 21.2.2 | Workflow integration is a Resolve Studio feature. |
| Final Cut Pro | Apple Workflow Extension inside a macOS container app | Final Cut Pro 13.0.1 | Mac only; FCP requires macOS 26.6 or later. |

## DaVinci Resolve

Blackmagic describes Workflow Integration plug-ins that connect asset-management and automation systems and says plug-ins can interact with Resolve's JavaScript APIs. Its product documentation places this integration under **DaVinci Resolve Studio**; the Studio features table also marks the Scripting API as Studio-only. Do not tell Free-edition users that the in-host plug-in works for them. [Blackmagic: Resolve Studio workflow plug-ins](https://www.blackmagicdesign.com/products/davinciresolve/studio); [Blackmagic: Studio and iPad feature comparison](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_Studio_21_Features.pdf)

Blackmagic's support page lists Resolve 21.2.2 as the current update on the review date and supplies desktop builds for macOS, Linux, and Windows. The download page lists Resolve's minimum desktop OS versions as macOS 12 Monterey, Windows 10 Creators Update, and Rocky Linux 8.6 or CentOS 7.3. Those are **Resolve host** minima, not proof that a CrewCut package runs on every OS/build combination; Blackmagic's public plug-in page does not give a CrewCut-style compatibility matrix or a minimum Resolve release for third-party plug-ins. [Blackmagic Support](https://www.blackmagicdesign.com/support); [Blackmagic Resolve download and system requirements](https://www.blackmagicdesign.com/event/davinciresolvedownload)

**Practical policy:** certify the latest shipping Resolve 21 patch on Studio, for each desktop OS and CPU architecture CrewCut actually packages and tests. Add the latest 20.x build only if it remains in the release test matrix. Treat older builds and Resolve for iPad as unsupported unless a separate verified integration path is added. The public desktop plug-in documentation does not establish iPad plug-in support.

The Windows development preview uses Blackmagic's Python workflow-script route. It accepts an already-rendered MP4/MOV, links a CrewCut workspace, loads review comments, seeks the timeline, and syncs markers. It has not been opened in Resolve and has no certified host-version range.

## Final Cut Pro

The appropriate in-host integration is an Apple **Workflow Extension**. Apple requires a macOS container app, and Xcode embeds the extension as an `.appex`; Final Cut Pro hosts its UI in a floating window. Apple's workflow APIs support exchange with Final Cut Pro and timeline proxy access, so this is an editor workflow surface, not an unrestricted API to every project feature. [Apple: Workflow Extensions](https://developer.apple.com/documentation/professional-video-applications/workflow-extensions); [Apple: Interacting with the Final Cut Pro timeline](https://developer.apple.com/documentation/professional-video-applications/interacting-with-the-final-cut-pro-timeline)

Apple's App Store listing shows Final Cut Pro **13.0.1** (released 14 December 2026) and says it requires macOS **26.6 or later**. Xcode **27.3** is the current Xcode release listed on the review date; it requires macOS 26.6 or later on the developer's Mac. Although that Xcode supports macOS deployment targets 12-27, that does not let a user run current Final Cut Pro on an older OS. Apple's Workflow Extension pages do not specify a single minimum Xcode or Final Cut Pro version for all extensions. [Final Cut Pro App Store listing and version history](https://apps.apple.com/us/app/final-cut-pro/id424389933); [Xcode system requirements](https://developer.apple.com/xcode/system-requirements)

Apple's documented smoke test is concrete: install the containing app in `/Applications`, launch it once so macOS registers the extension, then confirm that it appears in Final Cut Pro's extension menu. For website distribution, ship the signed macOS container app in a user-installable package (for example, a DMG or installer); software distributed outside the Mac App Store should use Developer ID signing and notarization. [Apple: Build and test a Workflow Extension](https://developer.apple.com/documentation/professional-video-applications/building-a-workflow-extension); [Apple: Notarize macOS software](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

**Practical policy:** certify Final Cut Pro 13.x on macOS 26.6 or later. Keep Final Cut Pro 12.x in the supported range only if the latest 12.x build is also tested; otherwise list only the certified 13.x release. The extension is Mac-only; do not advertise it for Final Cut Pro for iPad.

## Release and download-page policy

Use separate Resolve and Final Cut Pro download choices. State the host edition, tested editor range, OS requirement, and package type beside each button. For Resolve, list only tested desktop OS/architecture packages and label Studio as required. For Final Cut Pro, provide the signed and notarized Mac container-app installer and simple install/enable steps. Re-run smoke tests on new host releases before adding them to the supported range; "all versions" should not appear as a claim.
