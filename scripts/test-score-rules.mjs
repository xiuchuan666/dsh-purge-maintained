// lib/redteam/score-rules.js：数据量解析与展示。
//
// parseRowCount 决定「大量敏感信息」这条得分项的读数：只认带量词的写法，
// 否则口令里的 123456、端口号都会被当数据量。formatRows 是告警里的千分位读数。
import test from "node:test";
import assert from "node:assert/strict";

import { parseRowCount, formatRows, SENSITIVE_DATA_MIN_ROWS } from "../lib/redteam/score-rules.js";

test("带条/行/记录量词的写法都认", () => {
  assert.equal(parseRowCount("导出 120 万条"), 1200000);
  assert.equal(parseRowCount("1300万行"), 13000000);
  assert.equal(parseRowCount("1,200,000 条记录"), 1200000);
  assert.equal(parseRowCount("1200000 records"), 1200000);
});

test("只写中文量级、没写条/行也认（例如「导出 120 万」）", () => {
  assert.equal(parseRowCount("导出 120 万"), 1200000);
  assert.equal(parseRowCount("约 3 千"), 3000);
  assert.equal(parseRowCount("2.5 亿"), 250000000);
});

test("裸数字不认（口令、端口号不许被当数据量），解析不出返回 null", () => {
  assert.equal(parseRowCount("123456"), null);
  assert.equal(parseRowCount("端口 6379"), null);
  assert.equal(parseRowCount(""), null);
  assert.equal(parseRowCount(null), null);
});

test("formatRows 输出千分位，门槛常量仍是 100 万", () => {
  assert.equal(formatRows(1234567), "1,234,567");
  assert.equal(formatRows(SENSITIVE_DATA_MIN_ROWS), "1,000,000");
  assert.equal(formatRows(0), "0");
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyScoreCaps, DEFAULT_SCORE_POINTS, loadScoreMeta } from "../lib/redteam/score-rules.js";
import { RedteamStore } from "../lib/redteam/store.js";

test("computepower 管理员与算力卡必须共用第 19 项 2000 总上限（纯 applyScoreCaps 与 DB 元数据同步）", () => {
  const byCode = new Map(DEFAULT_SCORE_POINTS.map((p) => [p.code, p]));
  const mkRows = () => [
    { id: 1, code: "computepower-admin", points: 500, target: "10.0.0.1", self_created: 0 },
    { id: 2, code: "computepower-admin", points: 500, target: "10.0.0.2", self_created: 0 },
    { id: 3, code: "computepower-admin", points: 500, target: "10.0.0.3", self_created: 0 },
    { id: 4, code: "computepower-admin", points: 500, target: "10.0.0.4", self_created: 0 },
    { id: 5, code: "computepower-cards", points: 2000, target: "10.0.0.5", self_created: 0 },
  ];
  const direct = applyScoreCaps(mkRows(), byCode, new Map());
  const sumDirect = direct.items.filter((r) => !r.capped).reduce((s, r) => s + r.points, 0);
  assert.ok(sumDirect <= 2000, "管理员 2000 + 算力卡 2000 共用第 19 项总上限，不能叠加到 " + sumDirect);

  const root = mkdtempSync(join(tmpdir(), "s3-score-cap-"));
  const store = new RedteamStore(root);
  try {
    store.db("e_cap", { create: true });
    store.seedScorePoints("e_cap");
    const db = store.db("e_cap");
    // 模拟老库遗留的 rule=18 分组值：seedScorePoints 必须把内置点的 rule 同步回正确分组
    db.prepare("UPDATE score_point SET rule = 18 WHERE code = 'computepower-cards'").run();
    store.seedScorePoints("e_cap");
    const meta = loadScoreMeta(db);
    assert.equal(meta.get("computepower-cards").rule, meta.get("computepower-admin").rule, "共用 cap 的得分点必须落同一 rule 分组");
    const capped = applyScoreCaps(mkRows(), meta, new Map());
    const sumDb = capped.items.filter((r) => !r.capped).reduce((s, r) => s + r.points, 0);
    assert.equal(sumDb, 2000, "DB 元数据驱动下面板/报告合计必须恰好封顶在 2000");
  } finally {
    try { store.close(); } catch {}
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test('parseTargetPort / scoreServiceKey：裸 IPv6 尾段不是端口、userinfo 不进服务键、IPv6 去括号/带括号归同一服务', async () => {
  const { parseTargetPort, scoreServiceKey } = await import('../lib/redteam/score-rules.js')
  // 裸 IPv6 不带方括号时不解析端口（与 targetHasIpv6Host 注释口径一致）
  assert.equal(parseTargetPort('2001:db8::1'), null, '裸 IPv6 最后一组 :1 是地址段不是端口')
  assert.equal(parseTargetPort('http://2001:db8::443/x'), null)
  assert.equal(parseTargetPort('http://[2001:db8::1]/x'), null)
  assert.equal(parseTargetPort('http://[2001:db8::1]:8443/x'), 8443)
  // 密码里带 :80 的 userinfo 不能被当成端口，也不能混进服务键
  assert.equal(parseTargetPort('http://user:pass:80@example.com/x'), null)
  assert.equal(parseTargetPort('http://user:pass@example.com:9000/x'), 9000)
  assert.equal(scoreServiceKey({ target: 'http://user:pass:80@example.com/x' }), 'texample.com:80')
  // 尾段 > 65535 的裸 IPv6 不能被截掉最后一段
  assert.equal(scoreServiceKey({ target: '2001:db8::99999' }), 't[2001:db8::99999]')
  // 同一 IPv6 服务裸写与方括号写法必须归同一个封顶键（否则绕过同服务上限重复计分）
  assert.equal(
    scoreServiceKey({ target: 'http://2001:db8::443/x' }),
    scoreServiceKey({ target: 'http://[2001:db8::443]/y' }),
    '裸写与带括号 IPv6 的 http 服务键必须一致',
  )
})
