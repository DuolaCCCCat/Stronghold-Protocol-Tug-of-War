import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkTranslation, format } from '../shared/i18n.js';

const messages = [
  '减少界面动效',
  '预览', '确认 · {name}', '正在确认…', '确认选择', '已确认', '队友已选择该指挥官',
  '正在准备战场', '部分资源不可用', '重试资源', '战场渲染失败',
  '正在恢复战局（{done}/{total}）', '正在加载战场资源（{done}/{total}）',
];
for (const lang of ['en', 'ja', 'ko', 'zh-TW']) {
  test(lang + ' 动效设置、选人和重连阶段消息完整，确认对象及进度占位符无损', () => {
    const pack = JSON.parse(readFileSync(new URL('../public/i18n/' + lang + '.json', import.meta.url), 'utf8'));
    for (const key of messages) {
      assert.ok(pack[key]?.trim(), key);
      const { problems, extras } = checkTranslation(key, pack[key]);
      assert.deepEqual([...problems, ...extras], [], key);
    }
    const name = '凯尔希·思衡托';
    assert.ok(format(pack['确认 · {name}'], { name }).includes(name));
    assert.notEqual(pack['预览'], pack['已确认']);
  });
}
