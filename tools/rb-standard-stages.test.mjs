import test from 'node:test';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { definitions, fixture, paired, previousPanels, review, stages } from './rb-standard-stages.mjs';
import baseline from './rb-standard-before.json' with { type: 'json' };

const { c:base, units } = library.get();
const c = standardConfig(base,2,77,units);
const defs = definitions(c,units);

test('标准分阶段复评遵守真实波次、卡池阶位和四席出生队形', () => {
  assert.ok(defs.has('enemy_1092_mdgint'));
  assert.ok(!defs.has(c.golem.id));
  for (const [stage, {max,tick,teams}] of Object.entries(stages)) {
    assert.equal((tick-c.spawning.firstWaveDelaySec*10) % (c.spawning.turnIntervalSec*10),0);
    if (max === 6) assert.ok(tick >= c.lanes.sixth);
    for (const u of defs.values()) {
      if (u.tier > max) continue;
      for (let i=0; i<teams.length; i++) {
        const a=fixture(defs,u.id,stage,i,0), b=fixture(defs,u.id,stage,i,1);
        assert.equal(defs.get(a.control).tier,u.tier);
        assert.deepEqual(a.seats.map(s=>s.slot),[0,1,3,4]);
        assert.deepEqual(a.seats.map(s=>s.ownerId),[1,2,4,5]);
        const cards = (match, idx)=>match.seats[idx].spawns.map(x=>[x.unitId,x.col,x.row]);
        for (const slot of [0,1,2,3]) assert.deepEqual(cards(a,slot),cards(b,(slot+2)%4));
        for (const seat of a.seats) for (const x of seat.spawns) {
          assert.ok(defs.get(x.unitId).tier <= max, stage+'/'+x.unitId);
          assert.ok(x.row>=0 && x.row<8 && x.col>=0 && x.col<6);
        }
      }
    }
  }
  assert.throws(()=>fixture(defs,'rb_op_wisdel','early'),/Unavailable/);
});

test('标准后期满编双方各两席，每人 14 张不重格，只有一张高阶测试棋子', () => {
  for (const u of defs.values()) if (u.tier>=5) for (const side of [0,1]) for (let i=0;i<4;i++) {
    const {seats}=fixture(defs,u.id,'late',i,side,true);
    assert.equal(seats[side*2].spawns[0].unitId,u.id);
    const spawns=seats.flatMap(s=>s.spawns);
    assert.equal(new Set(spawns.map(s=>s.cardId)).size,56);
    for (const s of seats) {
      assert.equal(s.spawns.length,14);
      assert.equal(new Set(s.spawns.map(u=>u.row*6+u.col)).size,14);
      assert.equal(s.spawns.filter(u=>defs.get(u.unitId).tier>=5).length,s.slot%3 ? 0 : 1);
    }
  }
  assert.throws(()=>fixture(defs,'rb_op_sbell2','mid',0,0,true),/Full trials/);
});

test('同卡镜像歧义归零，双波复现一致，评分别混合不同长度的样本', () => {
  const job = {id:'enemy_1002_nsabr', stage:'early', layout:2, waves:2};
  const result = paired(c,defs,job);
  assert.deepEqual(paired(c,defs,job),result);
  assert.equal(result.margin,0);
  assert.equal(result.edges[0]+result.edges[1],0);
  assert.ok(result.damage > 0 && result.exchanges > 0);
  const [row] = review(units,[result]);
  assert.equal(row.trials,2);
  assert.equal(row.peers,1);
  assert.equal(row.delta,0);
  assert.throws(()=>review(units,[result,{...result,waves:1}]),/Separate/);
});

test('旧面板只读，替换数据不会污染正式单位；每组内相对中位数独立排名', () => {
  const id = 'enemy_7005_xbbull';
  const current = defs.get(id), old = previousPanels(defs,baseline);
  assert.notEqual(old.get(id),current);
  assert.equal(old.get(id).atk,331);
  assert.equal(old.get(id).hp,1494);
  assert.equal(defs.get(id),current);
  assert.throws(()=>previousPanels(defs,{[id]:{hp:-1,atk:7}}),/Invalid/);
  const job = {id,stage:'early',layout:0,waves:1};
  const ref = paired(c,defs,job);
  const rows = review(units,[{...ref,margin:2},{...ref,id:'enemy_1002_nsabr',margin:0},
    {...ref,id:'enemy_1003_ncbow',margin:10}]);
  assert.deepEqual(rows.map(r=>[r.peers,r.rank,r.delta]),[[2,1,1],[2,2,-1],[1,1,0]]);
});
