import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { restoreSealedArchiveFromAiBase } from "../lib/sealed-restore.js";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sealed-restore-"));
  const resources = path.join(root, "resources");
  const appDir = path.join(resources, "app");
  const aiBase = path.join(appDir, "node_modules", "@deepseek-ai");
  fs.mkdirSync(path.join(aiBase, "dsh-agent-instructions", "lib"), { recursive: true });
  fs.writeFileSync(path.join(aiBase, "dsh-agent-instructions", "lib", "index.js"), "ok\n");
  fs.writeFileSync(path.join(resources, "app.asar.bak"), "original archive");
  return { root, resources, appDir, aiBase, archive: path.join(resources, "app.asar") };
}

test("restoreSealedArchiveFromAiBase：移开解包目录并把 bak 改回 app.asar", (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const r = restoreSealedArchiveFromAiBase(f.aiBase, { now: () => 123 });
  assert.equal(r.restored, true);
  assert.equal(fs.existsSync(f.archive), true);
  assert.equal(fs.readFileSync(f.archive, "utf8"), "original archive");
  assert.equal(fs.existsSync(path.join(f.resources, "app")), false);
  assert.equal(fs.existsSync(path.join(f.resources, "app.dshpurge-reverted-123")), true);
  assert.equal(r.movedTo, path.join(f.resources, "app.dshpurge-reverted-123"));
});

test("restoreSealedArchiveFromAiBase：备份名撞车时自动加序号", (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(f.resources, "app.dshpurge-reverted-123"));
  const r = restoreSealedArchiveFromAiBase(f.aiBase, { now: () => 123 });
  assert.equal(r.restored, true);
  assert.equal(path.basename(r.movedTo), "app.dshpurge-reverted-123-1");
});

test("restoreSealedArchiveFromAiBase：无需还原时不动盘", (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(f.archive, "already restored");
  assert.deepEqual(restoreSealedArchiveFromAiBase(f.aiBase), { restored: false, reason: "no-swap-backup" });
  assert.equal(fs.existsSync(f.appDir), true);
  assert.equal(fs.existsSync(`${f.archive}.bak`), true);
  assert.equal(restoreSealedArchiveFromAiBase("").reason, "no-ai-base");
});

test("restoreSealedArchiveFromAiBase：改回 asar 失败时把解包目录滚回去", (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  let calls = 0;
  assert.throws(
    () => restoreSealedArchiveFromAiBase(f.aiBase, {
      renameSync(from, to) {
        calls += 1;
        if (calls === 2) throw new Error("disk busy");
        fs.renameSync(from, to);
      },
    }),
    /disk busy/,
  );
  assert.equal(fs.existsSync(f.appDir), true);
  assert.equal(fs.existsSync(f.archive), false);
  assert.equal(fs.existsSync(`${f.archive}.bak`), true);
});
