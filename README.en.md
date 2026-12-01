<div align="center">

<img src="app-icon.png" width="128" alt="PawType icon" />

# PawType

**You type, the cat types.**

A keyboard & mouse–synced desktop pet for macOS and Windows · six cats take turns keeping you company

[Download](../../releases/latest) · [中文](README.md)

<img src="docs/images/cat-0.png" width="300" alt="Siamese cat typing" />
<img src="docs/images/shift-standoff.png" width="300" alt="Two cats in a forehead standoff during a shift change" />

</div>

## Features

- **Keyboard sync**: the paw lands on the matching key of a mini keyboard, the key lights up and its label floats away. Modifier legends follow your OS (Ctrl / Win / Alt on Windows, ⌃ ⌥ ⌘ on macOS)
- **Mouse sync**: the cat grabs a tiny mouse that follows your cursor; its eyes track the pointer and its head turns slightly to follow. Left / right / middle clicks react
- **Gamepad sync**: Xbox / PlayStation / Switch Pro controllers make the cat tap too
- **Keeps an eye on your AI coding agent**: with Claude Code or Codex, the cat types along while the agent works, turns and waves (with a meow and a red "!") when the agent is waiting for your approval, and hops happily when it's done. Multiple sessions are tracked; waiting ones take priority. One-click setup for Claude Code in Settings → AI (adds a few `X-PawType`-tagged curl hooks to `~/.claude/settings.json`, backs it up first, removable); a one-line `notify` config for Codex. The cat only listens on `127.0.0.1:47823` and only reads event names, session ids and tool names — never prompts, replies or code
- **Alive when idle**: the cat breathes, sways its tail and blinks; every few seconds it flicks an ear, looks around, tilts its head, licks a paw or yawns. After 3 minutes without input it dozes off and wakes the moment you type. Idle frames run at about 24 fps and can be turned off in Settings → Appearance
- **Shift change**: 6 cats (Siamese, Black, Orange-and-white tabby, Ginger, Tuxedo, British Blue). The new cat walks in from the left, the old one notices and turns, the two **arch their backs and stand nose-to-nose for 3 seconds** (with a hiss), then the old one walks off and the new one hops into the seat. Double-click the cat, use the menu, or auto-rotate every 15 / 30 / 60 minutes. Animation and voice can be turned off
- **Hats**: beanie, crown, bow, headphones, sunglasses
- **Synthesized sounds** (no recorded samples): MX Clear (tactile), MX Blue (clicky), Red (linear) switches; crisp or heavy mouse clicks; separate toggles and volume
- **Privacy mode** for screen sharing: gentle taps only, no key names, no key positions, no sound
- **Pause**: the cat dozes off
- **Auto-hide in fullscreen** browsers, video players, presentations and meeting apps
- **Click-through**, size 40%–140%, launch at login, today's keystroke counter, single instance

## Install

Grab the latest build from [Releases](../../releases/latest):

| OS | File | Supported |
| --- | --- | --- |
| macOS | `PawType_x.y.z_universal.dmg` | macOS 11+ — Apple silicon and Intel |
| Windows | `PawType_x.y.z_x64-setup.exe` / `.msi` | Windows 10 (1809+) / 11, x64 |
| Windows on ARM | `PawType_x.y.z_arm64-setup.exe` | Snapdragon X and other ARM laptops |

**macOS**: the app isn't notarized. On macOS 15+, open it once, then go to *System Settings → Privacy & Security* and click *Open Anyway* (or run `xattr -cr /Applications/PawType.app`). Then enable PawType under *Privacy & Security → Accessibility* so the cat can hear your keyboard — no restart needed.

**Windows**: if SmartScreen appears, click *More info → Run anyway*. No extra permission required.

## Privacy

PawType only reads *which* key or mouse button is down and where the cursor is. It never reads typed text or the clipboard, never stores key history, never touches the network. The AI-agent alerts listen on `127.0.0.1` only and read nothing but event names, session ids and tool names. The only things saved locally are your settings, the window position and today's keystroke count.

## Build from source

Requires Node.js 20+, Rust 1.87+ and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev
npm run tauri build
```

Push a `v*` tag to let GitHub Actions build macOS universal, Windows x64 and Windows ARM64 installers into a draft release.

## Credits

Inspired by [Clack Clack](https://github.com/Chingyim/Clack-Clack), [BongoCat](https://github.com/ayangweb/BongoCat) and Bongo Cat on Steam. All artwork and sounds in PawType are drawn and synthesized in code; no assets from those projects are included.

## Buy the cats a treat

PawType is free and open source, and will stay that way. There is no paid version and nothing is locked behind a tip.

If the cats have kept you company through a lot of typing, you're welcome to buy them a can of cat food 🥫 via Alipay (scan with the Alipay app). Starring the repo, opening an issue or telling a friend helps just as much.

<img src="docs/images/donate-alipay.png" width="260" alt="Alipay QR code" />

## License

[MIT](LICENSE)
