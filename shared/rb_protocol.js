// shared/rb_protocol.js
// 前后端共用：1v1 / 2v2 / 3v3 卫戍协议：拉锯战（波次边界同步 + 客户端确定性战斗）WebSocket 协议定义

// Bump when clients require a new gateway capability. Static JS can change under a live Node process.
export const RB_PROTOCOL_VERSION = 37;
export const RB_TEAM_SIZES = Object.freeze([1, 2, 3]);

export const RB_MSG = {
  S2C_BRIEFING: 'rb_s2c_briefing',
  C2S_SKIP_PREVIEW: 'rb_c2s_skip_preview',
  C2S_PICK_COMMANDER: 'rb_c2s_pick_commander',
  C2S_COMMAND: 'rb_c2s_command',
  S2C_COMMAND: 'rb_s2c_command',
  C2S_LANE_DRAFT: 'rb_c2s_lane_draft',
  S2C_LANE_DRAFT: 'rb_s2c_lane_draft',
  S2C_DRAFT_STATUS: 'rb_s2c_draft_status',
  C2S_LANE_ORDER: 'rb_c2s_lane_order',
  C2S_DEMOLISH_TECH: 'rb_c2s_demolish_tech',
  C2S_SCAN: 'rb_c2s_scan',
  S2C_LANE_CHECK: 'rb_s2c_lane_check', // checking = first unconfirmed tick or null
  S2C_LANE_ORDER: 'rb_s2c_lane_order',
  // === C2S: 房间与大厅 ===
  C2S_PRESENCE: 'rb_c2s_presence',
  C2S_QUICK_MATCH: 'rb_c2s_quick_match',
  C2S_LIST_PLAYERS: 'rb_c2s_list_players',
  C2S_INVITE: 'rb_c2s_invite',
  C2S_RESPOND: 'rb_c2s_respond',
  C2S_PUBLIC_ROOM: 'rb_c2s_public_room',
  S2C_PLAYERS: 'rb_s2c_players',
  S2C_INVITE: 'rb_s2c_invite',
  S2C_INVITE_RESULT: 'rb_s2c_invite_result',
  S2C_QUEUE: 'rb_s2c_queue',
  S2C_ENTER_ROOM: 'rb_s2c_enter_room',
  C2S_COMMUNICATE: 'rb_c2s_communicate',
  S2C_COMMUNICATE: 'rb_s2c_communicate',
  C2S_JOIN_ROOM: 'rb_c2s_join_room', // { room, name, avatarId, illustration, live, cups, intent, token, teamLimit?, resume }
  C2S_LEAVE_ROOM: 'rb_c2s_leave_room',
  C2S_RETURN_ROOM: 'rb_c2s_return_room', // acknowledge only this seat
  S2C_RETURN_STATUS: 'rb_s2c_return_status', // { returns: { returned, total } }
  C2S_UPDATE_PROFILE: 'rb_c2s_update_profile',
  C2S_SET_ROOM_MODE: 'rb_c2s_set_room_mode', // { teamLimit: 1 | 2 | 3 } host only
  C2S_ROOM_CHAT: 'rb_c2s_room_chat',
  S2C_ROOM_CHAT: 'rb_s2c_room_chat',
  C2S_PING: 'rb_c2s_ping',
  S2C_PONG: 'rb_s2c_pong',
  C2S_SELECT_SIDE: 'rb_c2s_select_side',
  C2S_TOGGLE_READY: 'rb_c2s_toggle_ready',
  C2S_SET_BOT: 'rb_c2s_set_bot',
  C2S_START_MATCH: 'rb_c2s_start_match',
  C2S_SPEED_VOTE: 'rb_c2s_speed_vote', // { agree: boolean }

  // === C2S: 建造岛与经济权威操作（服务端即时校验） ===
  C2S_QUICK_SORT: 'rb_c2s_quick_sort', // no payload, disables B and M
  C2S_DRAW_UNIT: 'rb_c2s_draw_unit', // Q: { col?, row? }
  C2S_SELL_PLOT_UNIT: 'rb_c2s_sell_plot_unit', // { plotUnitId }，金额由服务端按阶位计算
  C2S_MOVE_PLOT_UNIT: 'rb_c2s_move_plot_unit', // 拖拽移位: { plotUnitId, col, row }
  C2S_TOGGLE_LOCK_PLOT_UNIT: 'rb_c2s_toggle_lock_plot_unit', // { plotUnitId } 切换单张卡的合成锁
  C2S_REQUEST_MERGE: 'rb_c2s_request_merge', // W: { a, b }
  C2S_CONFIRM_MERGE: 'rb_c2s_confirm_merge', // 选卡: { index: 0|1|2 }
  C2S_CANCEL_MERGE: 'rb_c2s_cancel_merge', // 取消(不清空缓存)
  C2S_BUILD_BENCH: 'rb_c2s_build_bench', // own workshop: { col, row }
  C2S_DEMOLISH_BENCH: 'rb_c2s_demolish_bench', // empty bench: { col, row }
  C2S_DEMOLISH_PYLON: 'rb_c2s_demolish_pylon', // own plot only: { col, row }
  C2S_BUILD_PYLON: 'rb_c2s_build_pylon', // S: { col: -2 | -1, row: 0..7 }
  C2S_ORDER_FACILITY: 'rb_c2s_order_facility',
  C2S_BUILD_TECH: 'rb_c2s_build_tech', // A/G: { key, col: -2, row: 0..6 }, top-left
  C2S_START_UPGRADE: 'rb_c2s_start_upgrade', // C/D/U/R/B/M
  C2S_SET_AUTOMATION: 'rb_c2s_set_automation', // { key: 'B', value: boolean } or { key: 'B', reserve: 0|200|400|600|800 } or { key: 'M', enabled: boolean } or { key: 'M', tier: 2..6 }
  C2S_ASSIGN_RANDOM_SPAWN: 'rb_c2s_assign_rand_spawn', // Z: { plotUnitId } (独占单目标 I/II 阶)
  C2S_CAST_TACTICAL_SKILL: 'rb_c2s_cast_tactical_skill', // skill, x, y
  S2C_TACTICAL_SKILL_SCHEDULED: 'rb_s2c_tactical_skill_scheduled', // skill, x, y, ownerId, side, triggerTick
  C2S_LAUNCH_NUKE: 'rb_c2s_launch_nuke', // N: { x, y } (立即校验并中断广播)

  // === C2S: 客户端战斗同步校验与里程碑 ===
  C2S_BATTLE_MILESTONE: 'rb_c2s_battle_milestone', // { event, side, tick, threshold?, treasureId? }
  C2S_STATE_HASH: 'rb_c2s_state_hash', // { tick, hash }

  // === S2C: 状态与广播 ===
  S2C_ROSTER: 'rb_s2c_roster', // { players: (seat|null)[], activeBlue, activeRed } 仅同阵营包含建造岛详情
  S2C_ROOM_STATE: 'rb_s2c_room_state', // { rbProtocol, slot, hostSlot, players, activeBlue, activeRed, token, teamLimit, remaining, chat }
  S2C_MATCH_START: 'rb_s2c_match_start', // { seed, matchPool, players, configVersion }
  // Complete self snapshots and sparse economy patches share the existing wire channel.
  S2C_SYNC_STATE: 'rb_s2c_self_econ_state', // { tick, self } includes benches, plotUnits and cooldowns.bench (absolute tick, also on team/replay views)
  // Lane balance patches and replay sync carry confirmed, confirmedMines [north, south], checking at top level.
  S2C_SELF_ECON_STATE: 'rb_s2c_self_econ_state', // { tick, patch } or { tick, self }
  S2C_TEAMMATE_PLOT_SYNC: 'rb_s2c_teammate_plot_sync', // 仅同队：slot, plotUnits, benches, pylons, engineeringBay, ghostAcademy, levels, queue, cooldowns, nukes, tacticalTiles, autoBuyReserve, autoBuy, autoMerge, autoMergeTier
  S2C_MERGE_OFFER: 'rb_s2c_merge_offer', // { sourceTier, options[], upgradeBlocked }
  S2C_WAVE_SPAWN_PACKET: 'rb_s2c_wave_spawn_packet', // 每 30s 前 1.5s 广播: { wave, spawnTick, blueWave, redWave }
  S2C_NUKE_SCHEDULED: 'rb_s2c_nuke_scheduled', // 即时广播: { ownerId, side, triggerTick, x, y, level }
  S2C_NUKE_INHERITED: 'rb_s2c_nuke_inherited', // 私发 { fromId, nukes: { sources, spent } }
  S2C_CORE_SHIELD: 'rb_s2c_core_shield', // { side, threshold, tick, until, durationSec, reduction }
  S2C_FINALE_WARNING: 'rb_s2c_finale_warning', // { tick, startTick }
  S2C_FINALE: 'rb_s2c_finale', // { tick, spawnTick, waves, tieSide }
  S2C_MILESTONE_CONFIRMED: 'rb_s2c_milestone_confirmed', // { event, side, tick, bounty, treasureId? }
  S2C_TICK_HEARTBEAT: 'rb_s2c_tick_heartbeat', // 每 2s 广播: { tick }
  S2C_SPEED_STATE: 'rb_s2c_speed_state', // { tick, speed, speedVote: { agreed: slot[], voters, need, on, speed } }
  S2C_RECONNECT_REPLAY_LOG: 'rb_s2c_reconnect_log', // 开局及重连同步 teamSize，固定蓝 0–2、红 3–5。公开波次 history，players 和 S2C_ROSTER 同样按阵营过滤
  S2C_HASH_MISMATCH_WARN: 'rb_s2c_hash_mismatch', // 开发期确定性审计告警
  S2C_MATCH_END: 'rb_s2c_match_end', // { winner, tick, returns, participants, finalStats?, settlement: { matchId, side, high, ... } }
  S2C_ERROR: 'rb_s2c_error', // { message, msgid?, params? }
};

export const RB_ERR = {
  INSUFFICIENT_CRYSTALS: 'INSUFFICIENT_CRYSTALS',
  PLOT_FULL: 'PLOT_FULL',
  TILE_OCCUPIED: 'TILE_OCCUPIED',
  ON_COOLDOWN: 'ON_COOLDOWN',
  LIMIT_REACHED: 'LIMIT_REACHED',
  INVALID_MERGE_PAIR: 'INVALID_MERGE_PAIR',
  TIER_NOT_ELIGIBLE: 'TIER_NOT_ELIGIBLE',
  NUKE_ALREADY_USED: 'NUKE_ALREADY_USED',
  NUKE_LOCKED: 'NUKE_LOCKED',
  INVALID_NUKE_POS: 'INVALID_NUKE_POS',
  PREREQ_MISSING: 'PREREQ_MISSING',
};
