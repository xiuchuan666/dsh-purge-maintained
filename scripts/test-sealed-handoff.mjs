// sealedAsarHandoff：web/CLI 进程只要自身 resources 里有 app.asar，也要能定位密封宿主。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sealedAsarHandoff } from "../lib/core.js";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sealed-handoff-"));
  fs.mkdirSync(path.join(root, "resources"));
  const exe = path.join(root, "DeepSeek Harness.exe");
  const asar = path.join(root, "resources", "app.asar");
  fs.writeFileSync(exe, "exe");
  fs.writeFileSync(asar, "asar");
  return { root, exe, asar };
}

test("sealedAsarHandoff：desktop 面沿用原行为", () => {
  const f = fixture();
  try {
    const h = sealedAsarHandoff({ surface: "desktop", execPath: f.exe, resourcesPath: path.join(f.root, "resources") });
    assert.equal(h?.exe, f.exe);
    assert.equal(h?.asar, f.asar);
    assert.equal(h?.swapAsar, true);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("sealedAsarHandoff：web 面带自身 resources/app.asar 也能定位", () => {
  const f = fixture();
  try {
    const h = sealedAsarHandoff({ surface: "web", execPath: f.exe, resourcesPath: path.join(f.root, "resources") });
    assert.equal(h?.exe, f.exe);
    assert.equal(h?.asar, f.asar);
    assert.equal(h?.swapAsar, true);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("sealedAsarHandoff：纯 web/CLI 进程仍不误认桌面安装", () => {
  const h = sealedAsarHandoff({ surface: "web", execPath: process.execPath, resourcesPath: undefined });
  assert.equal(h, null);
});
