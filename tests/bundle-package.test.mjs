import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const packageUrl = new URL("../package.json", import.meta.url);
const patchUrl = new URL("../cordis.patch.yml", import.meta.url);

test("package declares both a bundle patch layer and a web client half", () => {
  const pkg = JSON.parse(fs.readFileSync(packageUrl, "utf8"));
  assert.equal(pkg.name, "dsh-model-router");
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.dsh.manifestVersion, 1);
  assert.deepEqual(pkg.dsh.bundle, { patch: "./cordis.patch.yml" });
  assert.equal(pkg.dsh.client.platform, "web");
  assert.ok(pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-conversation"));
  assert.ok(pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-settings"));
  // 0.3.0 删掉了 settings-plugins 包；plugin-manager 自 0.2.1 起一直存在，
  // 两代都提供 plugins.bundle.config 插槽。
  assert.ok(pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-plugin-manager"));
  assert.equal(pkg.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-settings-plugins"), false);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.peerDependencies["@deepseek-ai/schemastery"], "~3.19.0");
});

test("the bundle patch carries exactly one row for this package", () => {
  const patch = fs.readFileSync(patchUrl, "utf8");
  assert.equal((patch.match(/- insert:/g) ?? []).length, 1);
  assert.equal((patch.match(/id: dsh-model-router/g) ?? []).length, 1);
  assert.match(patch, /name: dsh-model-router/);
  assert.match(patch, /enabled: true/);
  assert.match(patch, /baseUrl: http:\/\/127\.0\.0\.1:18080/);
  assert.match(patch, /order: 25/);
});

test("the bundle patch ships no credentials", () => {
  const patch = fs.readFileSync(patchUrl, "utf8");
  assert.doesNotMatch(patch, /^\s*username:\s*\S+/m);
  assert.doesNotMatch(patch, /^\s*password:\s*\S+/m);
});