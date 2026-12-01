<div align="center">

<img src="app-icon.png" width="128" alt="PawType 图标" />

# PawType 猫猫打字员

**你敲键盘,它也敲键盘。**

住在桌面角落的键鼠同步桌宠 · macOS / Windows · 6 只猫轮流陪你上班

[下载](../../releases/latest) · [功能](#功能) · [安装](#下载安装) · [常见问题](#常见问题) · [请猫猫吃罐罐](#请猫猫吃罐罐) · [English](README.en.md)

<img src="docs/images/cat-0.png" width="300" alt="暹罗猫在敲键盘" />
<img src="docs/images/shift-standoff.png" width="300" alt="换班时两只猫顶额头对峙" />

</div>

---

## 功能

### 🐾 键鼠同步
- **敲键盘**:猫爪落到迷你键盘上对应的键帽,那颗键会亮,按过的键名从键帽上方飘起来
- **动鼠标**:猫侧身伸爪握住小鼠标,跟着你的光标一起挪;眼睛盯着光标,脑袋也跟着微微转过去
- **点鼠标**:左键 / 右键 / 中键都有反应和声音
- **手柄**:插上 Xbox / PS / Switch Pro 手柄,按键猫也会拍,键名飘出来
- **键帽刻字**:迷你键盘上印着字母;在 Windows 上修饰键显示 Ctrl / Win / Alt,在 mac 上显示 ⌃ ⌥ ⌘

### 🤖 替你盯着 AI 助手
用 Claude Code / Codex 写代码时,AI 跑长任务你去干别的,经常错过它在等你点「允许」。现在交给猫:

- **AI 在干活**:你没在打字时,猫低头替它在键盘上噼里啪啦地敲,右上角显示「Claude 干活中」
- **AI 等你确认**:猫抬头看着你、举起爪子招手,头旁边冒出红色感叹号,并喵一声;一直没人理,每分钟再提醒一次
- **AI 干完了**:猫闭眼开心地蹦两下,喵一声,「Claude 干完啦 ✓」
- 同时开好几个会话也行,有一个在等你就优先提醒那个

| 干活中 | 等你确认 | 干完了 |
| :---: | :---: | :---: |
| <img src="docs/images/agent-working.png" width="240" /> | <img src="docs/images/agent-waiting.png" width="240" /> | <img src="docs/images/agent-done.png" width="240" /> |

**怎么接入**:设置 → 🤖 AI 助手 →「一键接入」Claude Code。会在 `~/.claude/settings.json` 的 hooks 里加几条带 `X-PawType` 标记的 curl 命令,原有配置不动,改之前自动备份;「移除」只删这几条。Codex 只支持「干完了」,设置页里有一行配置可以复制进 `~/.codex/config.toml`。

猫只在本机 `127.0.0.1:47823` 收「在干活 / 等确认(哪个工具)/ 干完了」这几种状态,对话内容、代码、命令原文一概不读;猫没开着时这些命令什么也不做,不会拖慢 AI。

### 😺 平时也在动
- 没人打字时猫不会定住:会呼吸、摆尾巴、眨眼,隔一阵抖抖耳朵、东张西望、歪头、舔爪子、打哈欠
- 键鼠 3 分钟没动静就打瞌睡,头一点一点地冒 z;一敲键盘立刻惊醒
- 打字时两只爪子悬在键盘上轮流按,停手后才放下
- 待机时只按约 24 帧 / 秒刷新;不想要可以在「设置 → 外观 → 待机动画」里关掉,画面就只在有键鼠动静时才刷新

| 舔爪子 | 打哈欠 | 打瞌睡 |
| :---: | :---: | :---: |
| <img src="docs/images/idle-groom.png" width="240" /> | <img src="docs/images/idle-yawn.png" width="240" /> | <img src="docs/images/idle-doze.png" width="240" /> |

### 🐱 猫猫换班
<img src="docs/images/breeds.png" width="720" alt="6 只猫" />

- 6 只猫可选:**暹罗猫、黑猫、黄粽子(橘白虎斑)、橘猫、奶牛猫、蓝猫**
- 换班时新猫从左边走进来,旧猫发现后转身,两只猫**弓背炸毛、鼻尖顶鼻尖对峙 3 秒**(带哈气配音 💢),旧猫掉头走掉、新猫跳到键盘前坐好
- 双击桌上的猫、菜单「猫猫换班」、设置里点头像都能换;也可以每 15 / 30 / 60 分钟自动换班
- 交换动画、对峙配音都能单独关掉(关掉动画就直接换)

| 进场 | 对峙 | 退场 |
| :-: | :-: | :-: |
| <img src="docs/images/shift-enter.png" width="240" /> | <img src="docs/images/shift-standoff.png" width="240" /> | <img src="docs/images/shift-exit.png" width="240" /> |

### 🎩 装扮
<img src="docs/images/hats.png" width="720" alt="帽子装扮" />

毛线帽、小皇冠、蝴蝶结、耳机、墨镜,每只猫都能戴。

### 🔊 音效(全部程序合成,不含任何录音素材)
- 键盘音色:**MX Clear 段落轴**、**MX Blue 青轴**、**红轴(线性,安静)**
- 鼠标音色:**清脆点击**、**游戏鼠标(厚重)**
- 键盘、鼠标各自独立开关和音量,设置里能试听;长按只响一次

### 🔒 隐私与专注
| 隐私模式 | 暂停同步 |
| :-: | :-: |
| <img src="docs/images/privacy.png" width="260" /> | <img src="docs/images/paused.png" width="260" /> |
| 共享屏幕时打开:只用双爪轻拍,**不显示键名、不亮具体键位、不出声** | 猫闭眼打瞌睡,不理键鼠 |

- **全屏自动躲起来**:浏览器、播放器、Keynote / PowerPoint / WPS、会议软件全屏时,猫自动收起并静音,退出全屏后回来
- **鼠标穿透**:点击直接穿过猫(本次运行有效,重启自动恢复,不会找不回猫)
- **今日敲击数**:菜单里能看,也可以显示在键盘下方,每天零点清零

### 其他
- 大小 40%–140% 可调;拖到哪记到哪(拔了外接屏会自动回到主屏)
- 菜单栏(mac)/ 托盘(Windows)猫头菜单,右键点猫也能打开同一个菜单
- 开机自启;再次打开程序不会多出一只猫,而是打开设置窗口
- 浅色 / 深色模式的设置窗口

---

## 下载安装

到 [Releases](../../releases/latest) 下载:

| 系统 | 下载 | 支持 |
| --- | --- | --- |
| macOS | `PawType_x.y.z_universal.dmg` | macOS 11 Big Sur 及以上(含 12 / 13 / 14 / 15 / 26),**Apple 芯片和 Intel 通用** |
| Windows(大多数电脑) | `PawType_x.y.z_x64-setup.exe` 或 `.msi` | Windows 10(1809+)/ Windows 11,64 位 |
| Windows on ARM | `PawType_x.y.z_arm64-setup.exe` | 骁龙 X 等 ARM 笔记本 |

### macOS

1. 打开 dmg,把 **PawType** 拖进「应用程序」
2. 第一次打开:因为没有付费的 Apple 开发者签名,系统会拦一下。
   - **macOS 15 及以上**:先双击打开一次 → 弹窗点「完成」→ 打开「系统设置 → 隐私与安全性」,拉到底点「仍要打开」
   - **macOS 14 及以下**:在「应用程序」里**右键 PawType → 打开 → 打开**
   - 也可以在终端执行一次:`xattr -cr /Applications/PawType.app`
3. 授权键盘监听:猫会提示你,到 **系统设置 → 隐私与安全性 → 辅助功能**,打开 **PawType**。授权后**不用重启**,猫自己就能听到了
4. 猫出现在屏幕右下角,菜单栏多一个猫头图标

> 只授权了一半?不授权「辅助功能」时猫只跟鼠标,不跟键盘。

### Windows

1. 运行 `PawType_x.y.z_x64-setup.exe`(装到当前用户,不需要管理员)
2. 如果出现「Windows 已保护你的电脑」:点 **更多信息 → 仍要运行**(同样是因为没有付费的代码签名证书)
3. 少数没有 WebView2 的 Windows 10 会自动装上(安装包里自带安装器)
4. 猫出现在屏幕右下角,任务栏右下角托盘里多一个猫头图标。Windows 不需要额外授权

---

## 使用

| 操作 | 效果 |
| --- | --- |
| 按住猫拖动 | 挪位置(会记住) |
| 双击猫 | 换班 |
| 右键猫 / 点菜单栏(托盘)猫头 | 打开菜单:换班、选猫、帽子、暂停、隐私模式、音效、穿透、设置、退出 |
| 菜单 →「设置…」 | 外观 / 键鼠同步 / 通用 / 关于 四页设置 |

---

## 隐私说明

- 只读取「哪个键、哪个鼠标键被按下」和光标位置,用来驱动动画和音效
- **不读取**输入法文字和剪贴板,**不保存**按键历史,**不联网**,**不上传**任何内容
- AI 助手提醒只监听本机 `127.0.0.1`,只收事件名、会话 id 和工具名,不读对话和代码:见 [`src-tauri/src/agent.rs`](src-tauri/src/agent.rs)
- 存在本机的只有:设置、窗口位置、今日敲击总数(一个数字)
- 全屏检测只看前台窗口的大小和程序名,不读窗口内容
- 代码完全开源,欢迎审查:按键处理在 [`src-tauri/src/input.rs`](src-tauri/src/input.rs)

---

## 从源码构建

需要:[Node.js 20+](https://nodejs.org/)、[Rust 1.87+](https://rustup.rs/),以及各平台的 [Tauri 依赖](https://v2.tauri.app/start/prerequisites/)(mac 装 Xcode Command Line Tools;Windows 装 Visual Studio C++ 生成工具)。

```bash
npm install
npm run tauri dev                                          # 开发调试
npm run tauri build                                        # 打当前平台的安装包
npm run tauri build -- --target universal-apple-darwin     # mac 通用包(需 rustup target add x86_64-apple-darwin aarch64-apple-darwin)
```

产物在 `src-tauri/target/**/release/bundle/` 下。

### 发布新版本

1. 改版本号:`package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 三处保持一致
2. 打 tag 并推送:
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
3. GitHub Actions 会自动构建 macOS 通用包、Windows x64、Windows ARM64,生成一个**草稿 Release**;到 Releases 页检查后点 **Publish**

### 项目结构

```
├── index.html / settings.html     两个窗口:桌上的猫、设置
├── src/
│   ├── scene.ts                   画猫、键盘、鼠标、换班动画(Canvas 2D,全部程序绘制)
│   ├── model.ts                   猫的状态:按键、鼠标、眨眼、待机小动作、瞌睡、换班、气泡
│   ├── agent.ts                   AI 助手多个会话的状态汇总(干活中 / 等确认 / 干完了)
│   ├── breeds.ts                  6 只猫的配色、帽子
│   ├── geo.ts                     场景坐标、迷你键盘布局、键名
│   ├── settings.ts                设置的读写和默认值
│   ├── pet/main.ts                猫窗口:收键鼠事件、菜单 / 托盘、换班、全屏躲藏
│   └── settings/                  设置窗口
├── src-tauri/src/
│   ├── input.rs                   全局键鼠 + 手柄监听(轮询,不读输入内容)
│   ├── agent.rs                   本机收 AI 助手 hook 事件;一键接入 / 移除 Claude Code
│   ├── sound.rs                   键鼠音效 / 哈气声 / 喵声的实时合成与播放
│   └── system.rs                  授权检查、全屏检测(mac / Windows 各一套)
└── .github/workflows/             CI 检查、打 tag 自动发版
```

技术栈:[Tauri 2](https://v2.tauri.app/)(Rust + 系统 WebView)、TypeScript、Canvas 2D;键鼠监听 [device_query](https://crates.io/crates/device_query),手柄 [gilrs](https://crates.io/crates/gilrs),音频 [rodio](https://crates.io/crates/rodio)。mac 安装包约 4MB。

---

## 常见问题

**猫不跟键盘动?**
mac 上检查「系统设置 → 隐私与安全性 → 辅助功能」里 PawType 是否打开。如果重装 / 升级过,先把旧的 PawType 条目用「−」删掉再重新添加。

**没有声音?**
设置 → 键鼠同步里看音效开关和音量;隐私模式、暂停同步、全屏躲藏时会自动静音。

**猫找不到了?**
点菜单栏 / 托盘的猫头。如果开了全屏躲藏,退出全屏它就回来;再打开一次 PawType 会弹出设置窗口。

**会拖慢电脑吗?**
没有动静时画面停帧;键鼠轮询只在一个后台线程里,开销很小。

**能加新猫吗?**
在 `src/breeds.ts` 里加一组配色即可,欢迎 PR。

---

## 致谢

灵感来自 [Clack Clack](https://github.com/Chingyim/Clack-Clack)(创意源于抖音博主「米粒」)、[BongoCat](https://github.com/ayangweb/BongoCat) 和 Steam 上的 Bongo Cat。本项目的猫、键盘和音效均为独立实现,由代码绘制 / 合成,不包含上述项目的任何素材。

## 请猫猫吃罐罐

PawType 免费、开源,以后也一直是。没有付费版,也没有「打赏解锁」的功能。

如果这几只猫陪你敲过不少字,愿意的话可以用支付宝请它们吃个罐头 🥫,多少都是心意。不方便也完全没关系:点个 ⭐ Star、提个 Issue、或者把它推荐给同样天天敲键盘的朋友,猫猫一样开心。

<img src="docs/images/donate-alipay.png" width="260" alt="支付宝收款码" />

## 许可

[MIT](LICENSE)
