# 卫戍协议：拉锯战 · Stronghold Protocol: Tug of War

- 所有 UI、CSS、动效或页面流转改动，均须先阅读并遵循 [DESIGN.md](DESIGN.md)，再修改实现、测试与文档。
- JavaScript 使用 ESM、两空格缩进。新增界面文本用 `t()` 或 `N_()`，同步四个 `public/i18n/` 语言包。参考 [规则](docs/RULES.md) 并同步测试和文档。无来源的机制假设注明 `[ASSUMED]`。
- 在 `server/sim_rb/` 修改结算。`server/sim/` 只保留共用依赖。确定性逻辑禁止 Node API、系统时间、`Math.random` 与平台近似数学函数，使用种子随机和 `server/sim/detmath.js`。保持重放与哈希一致。
- 新增开场技能、增益、护盾、免伤、召唤、弹药消耗、暖机和计时均由首次接敌触发。使用 `server/sim_rb/firstContact.js` 或合法目标门控。脱战不重置。验证无敌军行军 25 秒、首击、完整持续和脱战。常驻被动与行军动作照常。
- 近战不拉射程。拥挤从碰撞、绕行和友军让位处理，保持敌方硬碰撞。血珀等非阻挡召唤物不得堵路或进入追击队列。
- 治疗梯度保持 45% 地板。V、VI 阶直接正治疗每轮每目标至少 100，再计减疗与缺血，决战孤身治疗者自疗不享受单人增益。变更须验证人数梯度和决战收尾。
- 变更构建源或管理覆盖，勿直接编辑生成的单位库、报告或图鉴。按序执行以下命令，再运行 `npm test`。

```sh
node tools/build-data.mjs --rb-economy
node tools/build-rb-units.mjs
node tools/rb-catalog.mjs
```

不得提交官方素材和本地缓存。视目录联接为只读，勿通过它们安装、写入或清理。完整部署见 [README](README.md)，目录分工与常见问题见[项目接手与排错](docs/HANDOFF.md)。
