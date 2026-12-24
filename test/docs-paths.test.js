import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const pkg = JSON.parse(read('package.json'));
const commands = pkg.scripts['build:rb'].split(' && ');
const title = '卫戍协议：拉锯战';
const en = 'Stronghold Protocol: Tug of War';

for (const file of ['README.md', 'AGENTS.md']) {
  test(file + ' 给出完整、有序的构建命令', () => {
    assert.equal(commands.length, 3);
    assert.ok(read(file).includes(commands.join('\n')));
    for (const command of commands) assert.ok(existsSync(command.split(' ')[1]));
  });
}

test('独立项目声明与上游署名', () => {
  for (const file of ['README.md', 'NOTICE.md']) {
    for (const text of [title, en, 'github.com/sganggs/Stronghold-Protocol', pkg.license]) assert.ok(read(file).includes(text));
  }
});

test('文档中指向项目文件的链接有效', () => {
  const docs = ['DESERT_ARENA', 'ENEMY_CATALOG', 'HANDOFF', 'RULES', 'THREE_LANE',
    'TIER_CALIBRATION', 'UPSTREAM_REUSE'].map(name => name + '.md');
  assert.deepEqual(readdirSync('docs').sort(), [...docs, 'img', 'research']);
  const indexes = readdirSync('docs/research', { withFileTypes: true });
  assert.equal(indexes.length, 7);
  for (const entry of indexes) assert.ok(entry.isFile() && entry.name.endsWith('.json'), entry.name);
  const root = ['README.md', 'AGENTS.md', 'DESIGN.md', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md'];
  for (const file of [...docs.map(name => join('docs', name)), ...root]) {
    for (const [, url] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      if (!url.startsWith('http')) assert.ok(existsSync(join(dirname(file), url.split('#')[0])), file + ' → ' + url);
    }
  }
});

test('项目名、入口和四套语言包一致', () => {
  for (const file of ['public/index.html', 'public/rb/index.html']) assert.ok(read(file).includes(title));
  for (const code of ['en', 'ja', 'ko', 'zh-TW']) {
    const pack = JSON.parse(read('public/i18n/' + code + '.json'));
    assert.ok(pack[title]);
    if (code === 'en') assert.equal(pack[title], en);
  }
});

test('README 的本地表清单覆盖构建和图鉴依赖', () => {
  for (const tool of [...commands.map(s => s.split(' ')[1]), 'tools/rb-elements.test.mjs']) {
    for (const [file] of read(tool).matchAll(/\.cache\/gamedata\/[\w/]+\.json/g)) {
      assert.ok(read('README.md').includes(file), file);
      assert.ok(existsSync(file), file);
    }
  }
});

test('生成的敌人选编覆盖全部可抽取敌人', () => {
  const catalog = read('docs/ENEMY_CATALOG.md');
  assert.ok(catalog.includes('[分阶校准](TIER_CALIBRATION.md)'));
  assert.ok(catalog.includes('[管理控制台](../public/rb/admin.html)'));
  const enemies = JSON.parse(read('data/rb_units_all.json')).filter(u => u.eligible && !u.charId);
  assert.ok(enemies.length);
  for (const u of enemies) assert.ok(catalog.includes(u.id), u.id);
});
