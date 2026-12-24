# 卫戍协议：拉锯战 · Stronghold Protocol: Tug of War

《卫戍协议：拉锯战》是一款基于 [Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol) 独立开发的非官方同人 PvP 网页游戏。V0.1.0 的等待室开放标准 2V2 和休闲 1V1 / 2V2 / 3V3，支持 AI 补位与局域网联机。

![version](https://img.shields.io/badge/version-0.1.0-2ea44f)
![license](https://img.shields.io/badge/code%20license-GPL--3.0--or--later-blue)
![node](https://img.shields.io/badge/node-22%20%7C%2024-339933)

## 声明

> [!IMPORTANT]
> - 本项目是玩家自制的**非官方同人作品**，与上海鹰角网络科技有限公司（Hypergryph）、Yostar 及其关联方无关，也未获得其授权或认可。
> - 《明日方舟》及「卫戍协议」的名称、角色、美术、模型、动画、音频、文本、游戏数据及截图归原权利人所有，**不适用 GPL-3.0**。
> - 包含或依赖上述游戏素材和数据的内容仅供学习交流与个人非商业娱乐，**严禁用于任何商业或盈利活动**，包括售卖、付费分发、收费开服、广告、付费会员、打赏和赞助。
> - 仓库提供源码、配置、数据索引、文档及部分实机截图，不附带游戏美术或音频素材。请确保你有权使用本地游戏副本，详见 [NOTICE.md](NOTICE.md)。
> - 权利人可通过 [Issue](https://github.com/DuolaCCCCat/Stronghold-Protocol-Tug-of-War/issues) 联系我们。收到通知后，我们会**立即删除**相关内容。
> - 本项目按现状提供，**不提供任何担保**。使用者自行承担相关风险。

English summary: [below](#english).

| 大厅 · 模式切换与联机入口 | 等待室 · 席位编排与 AI 补位 | 策略选择 · 指挥官策略画廊 |
|---|---|---|
| ![大厅](docs/img/lobby.jpg) | ![等待室](docs/img/room.jpg) | ![策略选择](docs/img/briefing.jpg) |
| **标准 2V2 · 切尔诺伯格攻城拉锯** | **休闲 3V3 · 多席轮转与军团交锋** | **作战结算 · 个人战报与全员战绩** |
| ![标准 2V2](docs/img/battle-standard.jpg) | ![休闲 3V3](docs/img/battle-casual.jpg) | ![作战结算](docs/img/settlement.jpg) |

## 目录

- [声明](#声明) · [简介](#简介) · [功能一览](#功能一览)
- [快速开始](#快速开始) · [一键启动](#一键启动) · [从源码部署](#从源码部署) · [本地客户端素材提取](#本地客户端素材提取)
- [系统要求](#系统要求) · [端口与配置](#端口与配置) · [局域网联机与远程游玩](#局域网联机与远程游玩) · [操作与快捷键](#操作与快捷键)
- [离线 AI 对局与服务端平衡采样](#离线-ai-对局与服务端平衡采样) · [文档](#文档) · [开发与测试](#开发与测试) · [项目结构](#项目结构)
- [许可证](#许可证) · [致谢与数据来源](#致谢与数据来源) · [贡献](#贡献) · [English](#english)

## 简介

蓝红两队互为攻守，玩家在各自的备战区招募棋子、合成升级、排兵布阵。部队按波次出发，自动行军并与敌军交锋。双方可以借助指挥官技能或战场设施推进战线，率先击破敌方基地的一方获胜。

## 功能一览

当前版本提供以下对战模式。

| 模式 | 人数 | 玩法 |
|---|---|---|
| 标准 | 2V2 | 四个备战席在战场下方一字排开。队友各自选择指挥官，双方在第 25 秒同时出兵，此后每 30 秒出兵一次。中圈在 1 分 15 秒开放，单独占领中圈累计满 30 秒的一方可召唤攻城爱国者。若对局持续 25 分钟仍未分出胜负，双方进入最终决战。 |
| 休闲 | 1V1 / 2V2 / 3V3 | 开局自动招募一名前排和一名对空棋子，队友按席位轮流出兵。按 `Z` 可更换增员单位，其小队人数随时间增加。玩家还可以建造设施、调度高阶棋子和施放干员主动技能。 |

休闲模式中，**抑制力场**会降低范围内双方受到的治疗，**过载脉冲**能眩晕范围内的敌军，**核弹**随时间提升威力。**观战席**可让 V、VI 阶棋子待命，方便与场上棋子互换。持有耀骑士临光、余或黍时，分别解锁**逐夜烁光**、**灶里乾坤**或**召唤炎佑**。干员在观战席待命时仍可使用对应技能。

标准和休闲模式的 AI 都会根据己方视野内的单位分布、移动方向和技能延时预测施法落点。

| 功能 | 说明 |
|---|---|
| **指挥官策略** | 当前可选的指挥官包括浮士德、霜星、爱国者、W、可露希尔、凯尔希·思衡托、歌蕾蒂娅和博士，每位指挥官都有两项专属技能。选中立绘头像即可查看技能效果和消耗，开战后可在技能舱查看剩余 SP。 |
| **兵种与技能** | 当前兵种池收录了多种可编选的标准敌人和多位拉锯战干员，每局从中抽取阵容。战斗中，单位可施放专属技能，造成元素损伤并触发元素爆发。素材齐备后，游戏会呈现 Spine 骨骼动画和 OfficialFx 原生特效。 |
| **3D 战场场景** | 目前，标准 2V2 在切尔诺伯格街头展开。在荒漠重工战场上，玩家可以通过「设置 → 画面 → 战场光照」切换「暮色重工」和「白昼荒漠」。 |
| **联机与重连** | 服务端管理席位、经济和出兵波次。浏览器以 10 Hz 的频率模拟战斗，逐帧绘制画面。断线后可重新加入原对局。 |
| **战报与战绩** | 结算时先显示个人战报，点击「查看全员战绩」即可比较双方表现。点击大厅的奖杯图标，可用 JSON 文件导入或导出本机战绩。更换浏览器前建议先导出备份。 |
| **电脑与手机** | 电脑端支持骨骼指针，手机端支持横屏触控。大厅会提示手机用户如何将游戏添加到主屏幕并从桌面全屏启动。 |

## 快速开始

**不安装《明日方舟》PC 客户端也能玩。** [Releases](https://github.com/DuolaCCCCat/Stronghold-Protocol-Tug-of-War/releases) 的两种 ZIP 都只需安装 [Node.js](https://nodejs.org/zh-cn/download) 22 或 24，无需 Git、Python 或本地素材提取。

- **推荐下载完整包**（`Stronghold-Protocol-Tug-of-War-v0.1.0.zip`）。解压后双击 `start.cmd`（macOS / Linux 运行 `./scripts/start.sh`）即可游玩。包含完整画面素材、切尔诺伯格 3D 街景、指挥官头像、模型和原生特效。
- **下载精简包**（`-lite.zip`）。启动方式相同，首次启动会联网自动下载数据表和基础素材，**无需提取本地素材即可开服、对战和联机**。部分干员缺少基建行军骨骼时会播放待机动画。部分敌方头像、骨骼、切城 3D 街景和原版设施模型会用占位图或通用几何体替代，OfficialFx 原生特效会改用精简版。之后可按需[从本地客户端补齐素材](#本地客户端素材提取)。
- **从源码构建**（`git clone`）。仓库不含预构建单位库。除 Node.js 外，还需联网下载数据表，并用 Python 从本机 PC 客户端提取移动骨骼和敌人模型，才能完成 `npm run build:rb`。

### 一键启动

将 ZIP 完整解压到独立目录，打开项目根目录，按所用系统选择启动方式。完整包也可先运行 `node tools/setup.mjs --check` 离线核验。

| 系统 | 启动方式 |
|---|---|
| **Windows** | 双击 `start.cmd` 或 `scripts\start-windows.bat`。 |
| **macOS / Linux** | 在终端运行 `./scripts/start.sh`。如果脚本没有执行权限，可改用 `sh scripts/start.sh`。 |

启动器会检查 Node.js 版本，按需安装依赖、下载数据表和基础素材，然后启动服务器并打开浏览器。两种发布包都已包含单位库、报告和图鉴，正常启动时无需重新构建。

[本机大厅](http://127.0.0.1:3225/)默认使用端口 `3225`。如果该端口已被占用，启动器会检查现有服务是否属于本项目且协议兼容。检查通过后会直接使用该服务，否则会尝试端口 `3226`。实际地址以终端显示为准。游玩时请保持服务器窗口开启，结束后可在该窗口按 `Ctrl+C` 停止服务。

首次游玩时，可点击大厅左上角的头像设置代号，选择「休闲」创建房间，在等待室切换到 1V1，添加一名 AI 对手后开始对局。开局已有两名棋子，前排默认获得增员。资金足够后，按 `Q` 招募新棋子，再点击备战区的空格放置。

### 从源码部署

```bash
git clone https://github.com/DuolaCCCCat/Stronghold-Protocol-Tug-of-War.git
cd Stronghold-Protocol-Tug-of-War
npm install        # 安装依赖，postinstall 会将前端依赖复制到 public/vendor/
npm run setup      # 下载游戏数据表、基础素材和字体，检测本地客户端并构建单位库
npm start          # 启动服务器（默认 http://127.0.0.1:3225/）
```

默认主分支为 `main`。正式版本通过 Git 标签（如 `v0.1.0`）和 [Releases](https://github.com/DuolaCCCCat/Stronghold-Protocol-Tug-of-War/releases) 发布。

`npm start` 启动服务器后，请在浏览器中打开终端显示的大厅地址。

| 使用场景 | 命令与说明 |
|---|---|
| 直连 GitHub 不稳定 | 运行 `npm run setup -- --asset-source=mirror` 优先使用镜像，也可用 `SP_GITHUB_PROXY` 指定代理前缀。直连或镜像下载失败时，工具会自动尝试 jsDelivr。 |
| 检查本地文件是否齐全 | 运行 `npm run setup -- --check` 进行只读检查。检查过程无需联网，也不会安装依赖或写入文件。 |
| 排查端口占用或局域网连接问题 | 运行 `npm run doctor` 检查依赖、素材、端口 `3225` 和 `3226`，并查看本机的局域网地址。 |

> 如果工作区通过 NTFS 目录联接共享 `node_modules`、`public/vendor`、`public/assets` 或 `public/fonts`，请将这些联接视为只读，在不含联接的独立副本中安装依赖、提取素材或清理文件。

### 本地客户端素材提取

为获得完整的画面和战斗特效，建议从本机的《明日方舟》PC 客户端提取素材。公开下载源可能缺少构建所需的敌人和召唤物头像、Spine 骨骼或干员移动动画。拉锯战中的前哨和设施模型、部分原生战斗特效也来自本地客户端。

提取素材需要 Python，建议使用 3.12 或更高版本。请将下方示例路径替换为客户端安装目录，或包含 `chararts`、`refs` 和 `spritepack` 的 `AB/Windows` 目录。

```powershell
npm run setup -- --game "D:\Arknights\AB\Windows"
```

在 Windows 上，如果未指定路径，工具会搜索常见安装位置，并在交互式终端中询问是否提取素材。

客户端与系统临时目录跨盘且无法创建符号链接时，提取器会在 `Arknights_Data` 临时创建 `.sp-client-bundles-*`，用硬链接合并热更新和底包，结束后自动清理。若客户端目录只读，可先在 PowerShell 设置 `$env:SP_EXTRACT_TMP = 'E:\Temp'`，指向客户端同卷已有的可写普通目录。两处都不能建立链接时，提取器会在复制前报告所需和可用空间。

基础素材包含八名 AI 干员的头像与立绘。大厅默认使用内置几何图案。缺少旧皮肤或 `seat-portrait` 时也能从已下载的立绘中选择。补图后可运行 `node tools/rb-cosmetics.mjs` 刷新索引。缺少指挥官裁切图时，策略页依次尝试备用头像和策略编号。

工具会自动创建或复用 Python 虚拟环境 `.venv-extract`，安装依赖，提取缺失的素材并构建单位库，最后补齐当前阵容的特效。如需重新提取，可加上 `--local`。裁切部分指挥官头像和生成切尔诺伯格街景还需另行准备本地文件，详见[提取流程](tools/local-extract/setup.mjs)。

<details>
<summary>手动分步部署（PowerShell，先完成 npm install）</summary>

先准备数据表、基础素材和字体。

```powershell
node tools/assets/rb-gamedata.mjs
node tools/fetch-assets.mjs
```

确认以下数据表已下载到对应目录，供构建单位库和生成图鉴时使用。

- `.cache/gamedata/excel/character_table.json`
- `.cache/gamedata/excel/skill_table.json`
- `.cache/gamedata/excel/enemy_handbook_table.json`
- `.cache/gamedata/levels/enemydata/enemy_database.json`

在项目根目录创建虚拟环境，将 `$ab` 改为本机的资源目录，再提取通用资源和拉锯战专用的模型、头像与设施。

```powershell
$ab = 'D:\Arknights\AB\Windows'
python -m venv .venv-extract
$py = '.\.venv-extract\Scripts\python.exe'
& $py -m pip install -r tools/local-extract/requirements.txt
& $py -X utf8 tools/local-extract/extract.py --game $ab
& $py -X utf8 tools/local-extract/extract.py --game $ab --only fx --fx-set used
& $py -X utf8 tools/extract-rb.py $ab
& $py -X utf8 tools/extract-rb.py $ab --outpost
& $py -X utf8 tools/extract-rb-icons.py $ab
& $py -X utf8 tools/extract-rb-facilities.py $ab
& $py -X utf8 tools/local-extract/doctor.py $ab
```

运行 `npm run build:rb` 构建单位库并生成图鉴，也可以依次执行以下命令。

```sh
node tools/build-data.mjs --rb-economy
node tools/build-rb-units.mjs
node tools/rb-catalog.mjs
```

构建完成后，在同一个 PowerShell 窗口中补齐阵容特效和外观索引。检查通过后即可启动服务器。

```powershell
& $py -X utf8 tools/extract-rb-fx.py --game $ab
node tools/rb-cosmetics.mjs
npm run setup -- --check
npm start
```

</details>

## 系统要求

| 使用场景 | 环境要求 |
|---|---|
| **开服端** | 可在 Windows、macOS 或 Linux 上运行，需要 Node.js 22 或更高版本及 npm。推荐使用 Node.js 24。服务端平衡采样依赖内置的 SQLite，使用 Node.js 22 时建议升级到 22.13 或更高版本。 |
| **游玩端** | 使用支持 WebGL 2 和 WebSocket 的现代浏览器，建议开启硬件加速。手机建议横屏游玩。加入他人房间无需安装 Node.js。 |
| **首次部署** | 下载依赖和素材需要联网。从本地提取素材还需安装 Python，并确保可以读取 PC 客户端的资源文件。 |

## 端口与配置

使用启动器时，可通过 `--host` 和 `--port` 指定监听地址和端口。以下命令让服务器监听本机所有 IPv4 接口，并用 `--no-open` 取消自动打开浏览器。

```sh
npm run launch -- --host 0.0.0.0 --port 3225 --no-open
```

如果已完成部署，可加上 `--no-setup` 跳过准备步骤。启动参数优先于对应的环境变量。直接运行 `npm start` 时，请用 `HOST` 和 `PORT` 设置监听地址和端口。

| 环境变量 | 默认行为与用法 |
|---|---|
| `PORT` | 默认使用 `3225`。该端口不可用时，启动器会尝试 `3226`。指定其他端口或直接运行 `npm start` 时，端口不会自动切换。 |
| `HOST` | 默认为 `127.0.0.1`，供本机访问。局域网联机时可设为 `0.0.0.0`。 |
| `RB_BALANCE` | 运行环境支持时，服务器默认采集对局样本。设为 `0` 可关闭采样。 |
| `SP_NO_BROWSER` | 设为 `1`、`true` 或 `yes` 后，启动器不会自动打开浏览器。 |
| `SP_ASSET_SOURCE` | 默认使用 `direct` 直接下载素材，设为 `mirror` 可优先使用镜像。 |
| `SP_GITHUB_PROXY` | 指定镜像模式下访问 GitHub 时使用的代理前缀。 |

在开服主机上打开[管理控制台](http://127.0.0.1:3225/rb-admin)，即可编选敌人、导入或导出配置、查看实战排行。服务器仅接受来自本机的管理写入请求。访问 `/rb-admin` 时，浏览器会跳转到 `/rb/admin.html`。若已更换端口，请将链接中的 `3225` 改为实际端口。

## 局域网联机与远程游玩

1. 在开服主机上运行 `npm run launch -- --host 0.0.0.0`，并在主机防火墙中允许可信局域网内的设备访问对应的 TCP 端口。
2. 将终端显示的局域网地址发给其他玩家，例如 `http://192.168.1.23:3225/`。请使用开服主机的实际地址，`127.0.0.1` 指向每位玩家自己的设备。
3. 房主在大厅创建房间，将同盟密钥或邀请链接发给其他玩家。待大家加入并准备就绪后，房主即可开始对局。标准 2V2 需要坐满四席，房主可在开战前用 AI 补齐空位。

异地游玩时，大家可以使用共同信任的虚拟局域网工具组网，再通过主机在虚拟网络中的地址进入大厅。网络需要同时支持 HTTP 和 WebSocket。

断线后，请用原来的浏览器返回房间。重连凭证保存在本机，重连前请勿清除该站点的数据。

## 操作与快捷键

| 按键 / 手势 | 操作 |
|---|---|
| `Q` | 招募棋子，再点击己方备战区的空格放置。拖动已有棋子可以调整站位。 |
| `W` | 发起合成，按面板提示选择合成结果。也可以将符合合成条件的棋子拖到一起。 |
| `E` | 锁定或解锁己方棋子。锁定的棋子不参与合成。 |
| `Z` | 休闲模式下，选中一名 I 或 II 阶棋子后按 `Z`（额外刷兵），将其设为增员单位。开局每波含本体共 5 人，对局每过 6 分钟增加 1 人，最多 10 人。 |
| `S` | 休闲模式下，打开或关闭建筑菜单。点击设施即可建造，资金不足时可预约一项，再次点击取消预约。 |
| `A` / `G` | 标准模式下按 `A` 回到备战区。休闲模式下，`A` 和 `G` 与 `S` 一样切换建筑菜单。 |
| `N` | 休闲模式的技能栏位于底栏右侧。有可用技能时按 `N` 查看操作提示。将技能图标拖到战场上瞄准，松开施放，拖回取消区可撤销。 |
| `D` / `F` | 标准模式下，`D` 和 `F` 分别对应指挥官的第一项和第二项技能。使用主动技能时按提示选择目标，被动技能自动生效。 |
| `Space` | 将镜头移回己方备战区。标准模式下可同时看到己方两个备战席和中圈。 |
| `1` / `2` | 休闲模式下，按 `1` 查看中线，按 `2` 查看敌方。 |
| 滚轮 / 拖动 | 用滚轮缩放画面，按住右键拖动可平移镜头。默认设置下，也可用左键拖动空地，或按住 `Shift` 配合 `W/A/S/D` 平移镜头。 |
| 点击 / 轻触 | 选中棋子、设施或视野内的作战单位即可查看详情。 |
| 长按 | 长按「自动购买」按钮并滑动可设置预留资金，长按「自动合成」按钮并滑动可选择合成阶位。 |
| 右键 / `Esc` | 右键可取消当前战场操作。`Esc` 可取消操作或关闭当前面板。确认策略前，也可按 `Esc` 收起技能详情。 |

电脑端默认开启**骨骼指针**，可在「设置 → 界面」中关闭。缺少本地手形图集、使用触控或开启高对比度模式时，游戏会改用系统指针。

手机用户可按大厅提示安装 PWA，或在浏览器菜单中选择「添加到主屏幕」，之后即可从桌面进入大厅。能否全屏显示取决于浏览器和操作系统。部署 PWA 时，请使用 HTTPS，并按照[应用清单](public/rb/manifest.webmanifest)在 `public/rb/icons/` 中放置图标文件。

## 离线 AI 对局与服务端平衡采样

内置 AI 可以批量模拟完整对局，方便比较同阶兵种的表现。离线模拟无需打开浏览器或启动联机服务器。

```sh
node tools/rb-ai-matches.mjs 30 17001
node tools/rb-samples.mjs --simulation
```

第一条命令以 `17001` 为起始种子，按 1V1、2V2、3V3 的顺序轮换，安排 30 场对局。工具会跳过当前构建版本已完成的对局。第二条命令导出离线样本。模拟数据保存在 `.cache/balance/ai/`，也可在管理控制台的「实战排行」中选择「离线 AI 模拟」查看结果。

支持采样的联机服务器默认记录已结算的对局，当前采样标签为 `beta`。服务器按构建指纹区分样本，与浏览器中的本机战绩分开保存。将 `RB_BALANCE` 设为 `0` 并重启服务器即可关闭采样。

如需补齐缺失的样本，可在管理控制台中点击「复算缺失对局」。以下命令可用于导出联机样本。

```sh
node tools/rb-samples.mjs
node tools/rb-samples.mjs --ai human
node tools/rb-samples.mjs --replay --ai human
```

`--ai human` 按席位筛选，统计真人玩家的表现。`--ai pvp` 按对局筛选，统计所有席位均为真人的对局。`--replay` 会重新模拟战斗，首次运行可能耗时较长。

导出联机样本会覆盖 `.cache/balance/reports/` 下的 `units.csv`、`tiers.csv`、`commanders.csv`、`skills.csv` 和 `balance.json`。清理缓存前，请先停止服务器并备份整个 `.cache/balance/` 目录。

## 文档

- [项目接手与排错](docs/HANDOFF.md)介绍目录分工、部署与构建流程，以及联机、战斗和画面问题的排查方法。
- [房间与战斗规则](docs/RULES.md) · [三路实验的历史规则](docs/THREE_LANE.md) · [荒漠重工战场](docs/DESERT_ARENA.md)
- [敌人选编](docs/ENEMY_CATALOG.md) · [分阶校准](docs/TIER_CALIBRATION.md) · [上游代码复用](docs/UPSTREAM_REUSE.md)

## 开发与测试

准备好数据表和本地素材后，运行 `npm run dev` 启动开发服务器。Node.js 会监听文件变化并自动重启服务。修改构建所用的源文件或管理控制台中的覆盖配置后，请重新生成单位库、报告和图鉴，再运行回归测试。

```sh
npm run build:rb
npm test
```

测试涵盖战斗模拟与重放、地图、管理功能、HTTP 和 WebSocket 通信、文档路径、攻击特效、单位在拥挤时的通行行为及多语言校验。网络测试需要本机回环连接。如需单独检查界面翻译，可运行以下命令。

```sh
node tools/i18n.mjs check --all --strict
node tools/i18n.mjs check --all --strict public/rb shared
```

## 项目结构

| 路径 | 用途 |
|---|---|
| [server/index.js](server/index.js) · [server/match_rb/](server/match_rb/) | HTTP 与 WebSocket 服务、房间、经济、波次和采样 |
| [server/sim_rb/](server/sim_rb/) · [server/sim/](server/sim/) | 拉锯战确定性模拟与共用依赖 |
| [public/rb/](public/rb/) · [public/js/](public/js/) | 大厅、等待室、策略、战场、战报、管理页与共用渲染组件 |
| [shared/](shared/) · [public/i18n/](public/i18n/) | 协议、规则及界面语言包 |
| [data/](data/) | 配置、地图、数据索引与构建产物 |
| [scripts/](scripts/) · [tools/](tools/) | 启动、部署、素材提取、构建、模拟和检查工具 |
| [test/](test/) · [docs/](docs/) | 回归测试、规则、接手指南与实机截图 |

## 许可证

本项目自行编写的代码和文档文字按 [GPL-3.0-or-later](LICENSE) 发布，并保留上游作者和贡献者的署名。Spine Runtimes 的附加许可及游戏内容的使用限制见 [NOTICE.md](NOTICE.md)。第三方库和字体沿用各自的许可证，详见[第三方声明](THIRD-PARTY-NOTICES.md)。

## 致谢与数据来源

感谢鹰角网络创作《明日方舟》，也感谢 [sganggs/Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol) 的作者和贡献者为本项目奠定基础。

- 头像设计参考了 [KurumiWWW/stronghold-protocol-avatar](https://github.com/KurumiWWW/stronghold-protocol-avatar)。
- 数据与资料来自 [Kengxxiao/ArknightsGameData](https://github.com/Kengxxiao/ArknightsGameData) 和 [PRTS](https://prts.wiki/)。
- 美术、模型与字体来源包括 [yuanyan3060/ArknightsGameResource](https://github.com/yuanyan3060/ArknightsGameResource)、[fexli/ArknightsResource](https://github.com/fexli/ArknightsResource)、[isHarryh/Ark-Models](https://github.com/isHarryh/Ark-Models)、[ArknightsAssets/ArknightsAssets2](https://github.com/ArknightsAssets/ArknightsAssets2) 和 [TimWangZi/The-font-of-Arknights](https://github.com/TimWangZi/The-font-of-Arknights)。
- 本地素材提取工具使用了 [Ark-Unpacker](https://github.com/isHarryh/Ark-Unpacker) 的解包代码和 [UnityPy](https://github.com/K0lb3/UnityPy)。

感谢 PixiJS、pixi-spine、three.js、Preact、htm 和 ws 的开发者。

## 贡献

欢迎通过 [Issue](https://github.com/DuolaCCCCat/Stronghold-Protocol-Tug-of-War/issues) 报告问题。请注明游戏版本、对战模式和浏览器，说明复现步骤、预期结果和实际表现。发布前请从文字、截图和日志中移除房间密钥及个人信息。

提交改动前请阅读 [AGENTS.md](AGENTS.md)。修改界面、动效或页面流程前，还需阅读 [DESIGN.md](DESIGN.md)。新增界面文案时，请同步更新各语言包。调整游戏规则时，请一并更新测试和文档。

请勿提交游戏素材、提取结果、本地缓存或目录联接。

## English

**Stronghold Protocol: Tug of War** is an independent, fan-made PvP browser game based on [Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol). Players recruit, merge and position units in their deployment areas. Each wave advances and fights automatically. The first team to destroy the opposing base wins.

In V0.1.0, the waiting room offers **Standard 2v2** and **Casual 1v1, 2v2 and 3v3**. In both modes, AI players can fill open slots and predict where to cast skills based on visible units, their movement and the casting delay.

In Standard, teammates choose commanders and deploy together. Press `D` or `F` for commander skills and `A` to return to your deployment area.

In Casual, each player starts with two automatically recruited units, one frontline and one anti-air. Teammates take turns deploying waves. The frontline unit initially receives reinforcements. Select a Tier I or II unit and press `Z` (Extra Spawns) to give it the reinforcements instead. The squad starts at five, including the original unit, and grows by one every six minutes up to ten.

Press `S`, `A` or `G` to open the build menu. Click a facility to build it or queue it if funds are low. Click again to cancel a queued order. **Suppression** reduces healing for both sides in its area, **Overload** stuns nearby enemies at the target location, and the **Nuke** grows stronger over time. A **Reserve Stand** holds a Tier V or VI unit for later deployment or a swap.

Nearl the Radiant Knight unlocks **Night-Scouring Gleam**, Yu unlocks **Enter the Stove's Palm**, and Shu unlocks **Summon Yan Guardian**. These skills remain available while the operator is in reserve. Drag a skill from the bottom-right bar onto the battlefield and release to cast, or drag it back to the cancel zone. Press `N` for a hint when a skill is available.

Both ZIPs on [Releases](https://github.com/DuolaCCCCat/Stronghold-Protocol-Tug-of-War/releases) require only [Node.js](https://nodejs.org/en/download) 22 or 24. You can host and play without Git, Python or the Arknights PC client. Both include the prebuilt unit library, report and catalog.

- **Full ZIP (recommended)** (`Stronghold-Protocol-Tug-of-War-v0.1.0.zip`). Extract the ZIP and double-click `start.cmd` on Windows or run `./scripts/start.sh` on macOS or Linux. It includes all visuals, including the 3D streets of Chernobog, commander portraits, models and native effects.
- **Lite ZIP** (`-lite.zip`). Use the same launcher. It automatically downloads data tables and base assets on first launch. **You can host and play multiplayer matches without extracting local assets.** Some operators use idle animations when their walking rigs are missing. Placeholders or simple shapes replace some enemy portraits and rigs, the 3D city and original facility models. Simplified effects replace native OfficialFx effects. To add missing assets later, install Python and run `npm run setup -- --local --game "<path to AB/Windows>"` with your own PC client.
- **Build from source** (`git clone`). The repository omits the prebuilt unit library, game art and audio bundles. Run `npm install` and `npm run setup -- --game "<path to AB/Windows>"`. Setup downloads data tables and uses Python to extract movement rigs and enemy models from your PC client before running `npm run build:rb`. The default branch is `main`. We publish versions through Git tags such as `v0.1.0` and GitHub Releases.

The launcher opens [the lobby](http://127.0.0.1:3225/) automatically. After building from source, run `npm start` and open the address printed in the terminal. For LAN play, run `npm run launch -- --host 0.0.0.0` and share the LAN address printed in the terminal. Other players can join from a browser.

This unofficial project is independent of Hypergryph and Yostar. The project's own code and documentation are licensed under [GPL-3.0-or-later](LICENSE). Arknights assets, game data and screenshots belong to their respective rights holders and are outside the scope of the GPL. Content that uses these materials is for personal, non-commercial use only. The project is provided without warranty. See [NOTICE.md](NOTICE.md) for details.
