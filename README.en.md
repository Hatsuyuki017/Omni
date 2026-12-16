<p align="center">
  <a href="https://omnii.dev/"><img width="100%" src="docs/readme/hero-en.webp" alt="Omni · A space for study and research" /></a>
</p>

<p align="center">Schedule a review, take notes on a paper and compare training runs in one workspace.</p>

<p align="center">
  <a href="https://omnii.dev/download"><img src="docs/readme/mac-en.svg" width="150" alt="Download for Mac" /></a>&nbsp;
  <a href="https://omnii.dev/omni/"><img src="docs/readme/web-en.svg" width="125" alt="Open web app" /></a>
</p>

<p align="center">
  <a href="https://omnii.dev/">Home</a> · <a href="README.md#demos">40 demos</a> · <a href="#install">Install</a> · <a href="https://github.com/Hatsuyuki017/Omni/releases/latest">Releases</a> · <a href="README.md">简体中文</a>
</p>

<a href="docs/demos/overview-mac.webp"><img src="docs/readme/workspace.webp" width="100%" alt="Mac workspace and floating Today panel" /></a>

## From the classroom to the lab

The [40 walkthroughs](README.md#demos) use sample accounts and data. The captions are in Chinese. Choose a topic below to jump to its demos.

| What you want to do | Where to start |
| --- | --- |
| [Plan your day](README.md#start) | Press **⇧⌘T** on Mac to show the Today panel, then pin it beside your work. Check the current session and the next event without switching windows. |
| [Review a mistake](README.md#practice) | The offline Mac workspace includes 919 questions across five courses. Record your reasoning alongside the answer, then press **⌘N** to schedule a review. |
| [Reproduce a paper](README.md#research) | Import a PDF or BibTeX record, annotate the paper and keep notes beside it. Run Python in a Jupyter Notebook in the same research workspace. |
| [Compare experiments](README.md#experiments) | Connect the [Python agent](agent/README.md), inspect metrics and logs, and export a LaTeX comparison table. Link a run to the paper that inspired it. |
| [Capture a discussion](README.md#writing) | Record decisions and follow-up tasks in meeting notes. Write study notes in Markdown with equations. |
| [Customize Omni](README.md#preferences) | Choose a palette, set fonts for each language, or switch between Chinese and English. |

<a href="docs/demos/palette.webp"><img width="100%" src="docs/readme/palettes.svg" alt="Palette samples from Markov’s Blackboard, Warm, Monet and OUC Default. Open the theme walkthrough." /></a>

<a id="install"></a>

## Get started

[Open the web app](https://omnii.dev/omni/) to try Omni in your browser. Sign in with your Omni or Quiz account to keep calendar entries and articles beyond the current guest session.

**Omni for Mac 1.3.1** runs on macOS 13 or later, on Apple silicon and Intel. Both packages include the app and the Today panel.

[Download DMG](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/Omni-macOS-universal.dmg) · [Download ZIP](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/Omni-macOS-universal.zip) · [SHA-256 checksums](https://github.com/Hatsuyuki017/Omni/releases/download/v1.3.1/SHA256SUMS.txt)

> **Check the source and checksum before installing.** This release is ad hoc signed and has not been notarized by Apple. Stop if the checksum differs, the file is damaged or macOS detects malware. Keep system protections enabled. [Installation guide in Chinese](https://omnii.dev/download#install) · [Apple’s guidance](https://support.apple.com/en-us/102445)

<details>
<summary><strong>Verify and install on Mac</strong></summary>

1. Download one package and the checksum file. In your download folder, run `shasum -a 256 Omni-macOS-universal.dmg` (use `.zip` for the ZIP). Compare the entire result with the matching entry in `SHA256SUMS.txt`.
2. If upgrading, back up your data and quit Omni and Omni Today first. Open the DMG or unpack the ZIP. Drag Omni.app into Applications and open it there.
3. If macOS blocks the first launch, review [Apple’s guidance](https://support.apple.com/en-us/102445) and the [release notes](https://github.com/Hatsuyuki017/Omni/releases/tag/v1.3.1) before proceeding.

</details>

## Where your data lives

- **Offline** stores practice, calendar entries and notes on this Mac. You can start without an account or a Python installation.
- **Cloud** stores your work in your account and supports research, experiment monitoring and practice across devices.
- **Local service** connects to existing local calendars, research and experiments. Starting the service requires Python 3.9 or later.

Switching workspaces does not transfer or merge data. The Today panel can still show local schedules and experiment names after cloud sign-out. Hide it with **⇧⌘T** before sharing your screen.

## Repository scope

This repository includes the public web and agent code and earlier desktop components. GitHub’s source archives do not contain the full build sources for the current Mac app. Use the DMG or ZIP to install it.

[Development notes](README.development.md) · [Research workspace](docs/Research-Architecture.md) · [Account and data](docs/Shared-Account.md) · [Agent and SDK](agent/README.md) · [Report an issue](https://github.com/Hatsuyuki017/Omni/issues)
