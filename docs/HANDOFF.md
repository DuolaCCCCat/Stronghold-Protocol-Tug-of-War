# 项目接手与排错

先读 [AGENTS.md](../AGENTS.md) 和[规则](RULES.md)。改界面、样式、动效或页面流程前先读 [DESIGN.md](../DESIGN.md)。按 `variant` 区分标准、休闲和三路实验。标准和三路都会使用 `lanes`，只看人数或该字段是否存在会走错分支。

## 从新克隆开始

1. 在独立目录安装 Node.js 22 或 24，依次运行 `npm install`、`npm run setup`、`npm run setup -- --check`。检查通过后运行 `npm start`。Windows 也可用根目录的 `start.cmd`。缺模型或头像时按[部署说明](../README.md#本地客户端素材提取)给 `setup` 传入自用客户端的 `--game` 路径。
2. 首次下载要让 [fetch-assets.mjs](../tools/fetch-assets.mjs) 构建 `public/fonts/fonts.css`。`--add-only` 跳过字体生成。若缺干员，核对 [29 名干员的配置](../data/rb_operator_overrides.json)、[下载计划](../tools/assets/plan.mjs)和[本地补缺](../tools/local-extract/versions.py)是否同步。确认头像、战斗和移动骨骼齐全。先构建单位库，再按阵容提取特效。
3. `node_modules`、`public/vendor`、`public/assets`、`public/fonts` 若为 NTFS 目录联接，只能读取。所有安装、下载、提取和清理脚本都应在写入前逐级用 `lstatSync` 检查路径，遇到联接或断链就拒写，参照 [linked()](../tools/deploy-paths.mjs)。不要通过联接修补上游。官方素材和本地缓存不提交。

## 生成 Release

从源码仓库执行，先完成下节的三步构建。完整包用同一版本的独立部署目录作为 `--assets-root`，避免混入开发机共享的美术库。默认素材源是当前项目。以下 PowerShell 示例从当前项目的 `.cache` 补齐缺失的缓存。

```powershell
npm run package -- --assets-root ..\zero-deploy-v010 --cache-root . --dry-run
npm run package:lite -- --dry-run
npm run package -- --assets-root ..\zero-deploy-v010 --cache-root . --out ..\release
npm run package:lite -- --out ..\release
node tools/package-smoke.mjs ..\release\Stronghold-Protocol-Tug-of-War-v0.1.0.zip
node tools/package-smoke.mjs ..\release\Stronghold-Protocol-Tug-of-War-v0.1.0-lite.zip
```

- `--dry-run` 核对输入和文件清单，不安装、不写包。默认输出到系统临时目录的 `stronghold-protocol-tug-of-war-release`。输出目录须在仓库和素材源之外。默认要求 Git 工作区干净，测试构建可用 `--allow-dirty`，覆盖同名 ZIP 用 `--force`。
- 两种包都在独立暂存目录执行 `npm ci --omit=dev --no-audit --no-fund`，并携带预构建单位库、报告和图鉴 `.cache/rb-catalog.js`，避免首次启动时因缺图鉴触发 `npm run build:rb`。精简包只需 Node.js 22 或 24，首次启动联网自动下载数据表和基础素材即可开服联机，无需 Python 或本地 PC 客户端。
- 完整包另含四张游戏数据表、基础和本地素材、切城五件、四张指挥官头像及博士骨骼和星芒。`--cache-root` 可指向项目根或其 `.cache`。转换器模型和主贴图直接放进包内 `public/assets/local/rb/`。
- 仅收入索引明确引用的动态、主题或席位资源，排除 `public/assets/local/fonts/`。暂存完成后扫描本机路径与用户名，`SP_PACKAGE_SCAN_USER=0` 仅关闭用户名匹配。包根的 `MANIFEST.json` 记录非素材文件的大小和 SHA-256。
- Windows 使用系统 `tar.exe`，其他系统需 `zip` 和 `unzip`。默认重新解压 ZIP，在独立进程用临时回环端口启动服务，逐项验证 HTTP。两种包都要求 `/assets/local/rb/catalog.js` 返回 HTTP 200，完整包还运行 `setup --check`。日志位于 `<zip>.smoke.log`。若使用 `--no-smoke`，请在验收时对每个可信成品单独运行上面的冒烟命令。

## 修改与验证

| 入口 | 职责 |
| --- | --- |
| [server/match_rb](../server/match_rb/) | 管房间、席位、经济、出兵和重连。改联机时同时检查消息可见范围和历史包。 |
| [server/sim_rb](../server/sim_rb/) | 逐拍结算移动、索敌、伤害、治疗与胜负。`server/sim/` 只保留共用依赖。 |
| [shared](../shared/) | 两端共用的协议、模式参数、阵容和规则。协议变动后同步部署两端。 |
| [public/rb](../public/rb/) | 页面、输入、客户端追帧、3D 场景、特效和战报。 |
| [tools](../tools/) | 素材、数值构建、图鉴与回归。改构建源或管理覆盖，生成的单位库、图鉴和分阶表由构建更新。内部报告写到 `.cache/rb-reports/`。 |

JavaScript 用 ESM 和两空格缩进。界面文案用 `t()` 或 `N_()`，同步 `public/i18n/` 的 en、ja、ko、zh-TW。机制改动同步测试与规则，无来源的假设标注 `[ASSUMED]`。在项目根目录依次运行下列命令。完整测试需要本机回环连接。

```sh
npm run build:rb
node tools/i18n.mjs check --all --strict
node tools/i18n.mjs check --all --strict public/rb shared
npm test
```

## 休闲模式接手要点

- 协议 37 的等待室开放标准 2V2 和休闲 1V1、2V2、3V3。三路实验保留为历史规则。休闲参数见 [rb_casual.js](../shared/rb_casual.js)。**抑制力场**、**过载脉冲**、**核弹**和**观战席**分别对应 `engineeringBay`、`converter`、`ghostAcademy` 和 `bench`。
- [RbApp.js](../public/rb/RbApp.js) 的 `tacticalArt` 指定主动技图标。**逐夜烁光**用耀骑士临光原版二技能图标，**灶里乾坤**用余原版三技能图标，缺图时回退到各自的干员头像。黍的**召唤炎佑**用炎佑的单位头像（`enemy_9012_acloon`）。
- [过载脉冲](../public/rb/facilityModel.js) 已接入 `trap_63.e942c4.ab` 中的原版高效能源转化装置 `trap_639_xb2ohfct`（`converter639`），模型或贴图加载失败时回退到程序化线圈。若 `public/assets` 是只读联接，在仓库根目录运行 `python tools/extract-rb-facilities.py "<AB/Windows 目录>" --dest .cache/rb-facilities --only converter639`。静态服务优先读取该缓存中的设施文件，缺失时逐文件回落到 `public/assets/local/rb/`。
- 标准和休闲 AI 共用 [botVision.js](../server/match_rb/botVision.js)，按公开战斗包还原战场，从己方视野内的单位移动和技能延时预测施法落点。

## 联机与重放

- **决战每 10 拍跳一次。** 模拟固定 10 Hz，每拍 100 毫秒游戏时间。[WaveSyncHost](../server/match_rb/WaveSyncHost.js) 的常规和决战心跳都按 `heartbeatIntervalSec` 换算。决战若硬编码 `t % 10 === 0`，原本每两拍的心跳会变成每秒一次。
- **等包和变速时画面停顿。** [RbApp](../public/rb/RbApp.js) 的 `stepUntil` 先用 `safeTick` 截断目标，只有世界实际前进后才写 `g.lastStep`。1× ↔ 1.5× 切换时，`g.sync` 和 `g.lastStep` 距当前时刻的间隔都乘以旧速度除以新速度。分别在等包、决战和切速前后逐帧看位置与插值。
- **重连后哈希分叉。** 固定同局种子、配置、卡池和消息顺序，从头重放，再从技能前摇中的快照恢复，逐拍比对 `computeHash()`。结算用种子 RNG 和 [detmath.js](../server/sim/detmath.js)，禁用系统时间、Node API、`Math.random` 和平台近似数学函数。镜头、骨骼、特效、帧率和战报统计不参与结算。
- **指挥官探针缺样本。** 运行 `node tools/probe-standard-2v2-match.mjs --replay --save` 生成 `.cache/rb-reports/standard-2v2.jsonl`。两个指挥官探针默认读取该文件，也可通过 `--input=<文件路径>` 指定同一构建的样本。

## 战斗排错

- **空走耗尽技能。** 新增开场增益、护盾、免伤、召唤、弹药消耗、暖机和计时由[首次接敌](../server/sim_rb/firstContact.js)或合法目标触发。`contactTick` 从 `null` 写成首拍后不重置。一次性技能在起手时记录已消耗，目标消失或读档不能重复触发。测空走 25 秒、首击、完整持续、脱战再接敌。常驻被动和行军照常。
- **近战挤在后排。** 在[碰撞处理](../server/sim_rb/collision.js)查同层友军让位和绕行，保留敌方硬碰撞。攻城时检查外侧绕行空间和实际接触点。血珀等非阻挡召唤物不占道、不进入追击队列。不要拉长射程。复测时分开记录破塔、接近核心、首次命中和到时未分胜负。
- **治疗异常或决战拖尾。** [治疗倍率](../server/sim_rb/traits.js)随同队治疗人数增加而下降，地板为 45%。V、VI 阶直接正治疗每轮每目标至少 100，分段时分摊，再算减疗和缺血。决战只剩治疗者本人时，自疗不享受单人加成。分别测 1、4、6、10 人和孤身收尾。
- **元素条与掉血不符。** 在 [element.js](../server/sim_rb/element.js) 分开查损伤积累和爆发结算。五种损伤各自积累，任一达到 500 就清空各条，爆发期间不再积累。再查该类型的即时伤害、持续伤害和状态，避免把加条量重复算成扣血。

## 画面与交互

- [Spine3DBridge](../public/rb/Spine3DBridge.js) 中，漂浮移动可沿用循环 `Idle`，坐标仍按模拟更新。不要每帧重开动画或用定身维持姿势。检查独立骨骼和人群合批下的移动、普攻、技能及死亡切换。
- 单发对群技能只向主目标或锁定落点发一条弹道，范围内逐人结算命中。独立索敌、连锁和齐射保留各段。定向特效按出手时的方向播放，红蓝镜像各验一次。[BattleFx](../public/rb/BattleFx.js) 按释放拍、来源、事件和目标匹配攻击。[OfficialFx](../public/rb/officialAttackFx.js) 接管后跳过同次精简弹道，资源缺失或分配失败时再回退。跟随特效要绑定有效挂点，单位离场、丢失视野或回放跳转时清理残留，避免特效悬在原地。
- [策略页](../public/rb/Briefing.js) 默认展示全量画廊。跳过预览与确认分区，本阶段显式选择后才能提交，以服务端锁定为准。连点跳过、重连和触控都要复测。跨卡光晕放在全局层，避免被卡片裁出硬边。保留大厅双轨动效和胜利过渡页。默认播放击破特写并用 680 毫秒渐变进入个人战报，开启游戏内减少动效时直接收束。

## 3D 场景

- **切尔诺伯格。** [街面](../public/rb/CityDeck.js)用 `07-16-0695` 素板，[备战区](../public/rb/CityWorks.js)用 `07-14-0494`。环形机件 `14-16-0158` 与内芯 `14-16-0019` 要压低下沉，避免遮人。外桥弧线与通行判定共用切点和半径，脚底、阴影和拾取保持同平面。已有完整勘景缓存时运行 `node tools/prepare-lane-city.mjs`，核对 29 个网格和四张图集。缺缓存时验证基础几何仍可用，见[三路战场](THREE_LANE.md)。
- **荒漠。** [地图预览](../public/rb/mapPreview.js)和实战共用地形与光照。改装配和材质后分别检查白昼、暮色、远近镜头及图集缺失情况。拾取仍以高度 0 为准。雾边羽化只影响画面，实体显示与拾取仍按实际视野判断，详见[荒漠战场](DESERT_ARENA.md)。
