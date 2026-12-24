import test from 'node:test';
import assert from 'node:assert/strict';
import { syncKingdomFx } from '../public/rb/KingdomFx.js';

const field = (x, y) => ({ kind:'domain', x, y, r:2, start:150, end:290 });
function fixture(fields) {
  const world = { tick:150, fields, c:{ map:{ corridor:{ walkableXBounds:[-24,24], walkableYBounds:[-6,6] } } } };
  const calls = [], ended = [], fill = [], border = [];
  const system = {
    active:true, tier:'full', lod:{level:0},
    lib:{has:k => k==='enemy_hlystp_skill01_range'},
    spawn(k, place, opts) {
      if (k==='enemy_hlystp_skill01_end') return ended.push(place.pos);
      assert.equal(k,'enemy_hlystp_skill01_range');
      assert.ok(opts.loop);
      const handle = { alive:true, kill() { this.alive = false; } };
      calls.push({ place,handle });
      return handle;
    },
  };
  const cam = {project:(x,y)=>({x,y}),scaleAt:()=>60};
  const domainGfx = {
    lineStyle() {}, beginFill() {}, endFill() {}, moveTo() {},
    drawPolygon(points) { fill.push(points); },
    lineTo(x,y) { border.push([x,y]); },
  };
  const battle = {fx:{domainGfx},cam,official:{system}};
  const draw = (enabled=true) => {
    fill.length = border.length = 0;
    syncKingdomFx(battle,world,enabled);
    return [...battle.kingdomFx?.tiles.values() ?? []];
  };
  return {world,system,calls,ended,draw,fill,border};
}

test('国度三片重合按交点对齐，40 格只绘制一圈外沿；重叠部分直到最后一片结束才消散', () => {
  const { world,calls,ended,draw,fill,border } = fixture([-2.5,.5,3.5].map(y=>field(4.5,y)));
  const tiles = draw();
  assert.equal(tiles.length,40);
  assert.equal(new Set(tiles.map(String)).size,40);
  assert.equal(fill.length,40);
  assert.equal(border.length,2*(4+10)*2);
  assert.deepEqual(calls.map(v=>v.place.pos),tiles.map(([x,y])=>[x-10,y-9,0]));
  draw();
  assert.equal(calls.length,40);
  world.fields.shift();
  world.tick++;
  assert.equal(draw().length,28);
  assert.equal(ended.length,12);
  assert.equal(calls.filter(v=>v.handle.alive).length,28);
  world.fields = [];
  draw();
  assert.equal(ended.length,40);
  assert.equal(new Set(ended.map(String)).size,40);
  assert.ok(calls.every(v=>!v.handle.alive));
  draw();
  assert.equal(ended.length,40);
});

test('国度暂停不重播，回放跳帧与倒退、关闭技能特效时立即回收且不播放消散', () => {
  const { world,calls,ended,draw,fill } = fixture([field(4.5,-.5)]);
  world.tick = 149;
  assert.equal(draw().length,0);
  for (const [i,tick] of [150,275,155,289].entries()) {
    world.tick = tick;
    const tiles = draw();
    assert.equal(tiles.length,16);
    assert.deepEqual(tiles,draw());
    assert.equal(calls.length,(i+1)*16);
    assert.ok(calls.slice(0,i*16).every(v=>!v.handle.alive));
    assert.ok(calls.slice(i*16).every(v=>v.handle.alive));
  }
  assert.equal(draw(false).length,0);
  assert.equal(fill.length,0);
  assert.ok(calls.every(v=>!v.handle.alive));
  assert.equal(ended.length,0);
  draw();
  world.tick = 290;
  assert.equal(draw().length,0);
  assert.equal(ended.length,16);
  assert.ok(calls.every(v=>!v.handle.alive));
});

test('省效、缺少本地资源或超过 40 个不同格时保留精确底纹，裁掉越界格', () => {
  const {world,system,calls,ended,draw,fill,border} = fixture([field(.5,.5),field(.5,.5)]);
  const tiles = draw();
  assert.equal(calls.length,16);
  assert.equal(border.length,32);
  system.lod.level = 2;
  assert.deepEqual(draw(),tiles);
  assert.ok(calls.every(v=>!v.handle.alive));
  system.lod.level = 0;
  system.active = false;
  assert.deepEqual(draw(),tiles);
  system.active = true;
  system.lib.has = ()=>false;
  assert.deepEqual(draw(),tiles);
  assert.equal(calls.length,16);
  system.lib.has = ()=>true;
  world.fields.push(field(-4.5,.5),field(5.5,.5),field(24.5,6.5));
  const all = draw();
  assert.equal(all.length,3*16+4);
  assert.equal(all.length,fill.length);
  assert.ok(all.every(([x,y])=>Math.abs(x)<=24 && Math.abs(y)<=6));
  assert.equal(calls.length,16);
  assert.equal(ended.length,0);
});
