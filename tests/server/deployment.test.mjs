import test from "node:test";
import assert from "node:assert/strict";
import { deploymentConfig } from "./deployment-config.mjs";
import { liveConfig } from "../../scripts/live-config.mjs";

test("main deploys only the existing shared app and preserves its runtime configuration", () => {
  for (const invalid of [undefined, "", "local-only", "not-a-database"]) {
    assert.throws(() => liveConfig(invalid), /D1_DATABASE_ID/);
  }
  const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const live = liveConfig(id, "/checkout");
  assert.equal(live.name, "cafe-admin-test");
  assert.equal(live.main, "/checkout/src/server/index.ts");
  assert.equal(live.workers_dev, true);
  assert.equal(live.preview_urls, false);
  assert.equal(live.keep_vars, true);
  assert.equal(live.vars, undefined);
  assert.equal(live.assets.directory, "/checkout/dist");
  assert.equal(live.assets.binding, "ASSETS");
  assert.deepEqual(live.assets.run_worker_first, [
    "/api",
    "/api/*",
    "/auth",
    "/auth/*",
  ]);
  assert.deepEqual(live.triggers.crons, ["17 * * * *", "* * * * *"]);
  assert.equal(live.d1_databases.length, 1);
  assert.equal(live.d1_databases[0].binding, "DB");
  assert.equal(live.d1_databases[0].database_id, id);
  assert.equal(live.d1_databases[0].database_name, live.name);
  assert.equal(live.observability.redact_query_string, true);
});

test("deployment stays unconfigured without distinct provisioned DB IDs and an explicit target", () => {
  assert.throws(() => deploymentConfig({}));
  const env = {
    DEPLOY_TARGET: "test",
    APP_ORIGIN: "https://synthetic.example.invalid",
    GOOGLE_CLIENT_ID: "synthetic-client",
    D1_DATABASE_ID: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
    OTHER_D1_DATABASE_ID: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
    D1_DATABASE_NAME: "synthetic-test-only",
  };
  assert.throws(() =>
    deploymentConfig({ ...env, OTHER_D1_DATABASE_ID: env.D1_DATABASE_ID }),
  );
  assert.throws(() =>
    deploymentConfig({
      ...env,
      OTHER_D1_DATABASE_ID: env.D1_DATABASE_ID.toUpperCase(),
    }),
  );
  assert.throws(() => deploymentConfig({ ...env, DEPLOY_TARGET: "preview" }));
  assert.throws(() =>
    deploymentConfig({
      ...env,
      APP_ORIGIN: "http://synthetic.example.invalid",
    }),
  );
  assert.throws(() => deploymentConfig({ ...env, GOOGLE_CLIENT_ID: "" }));
  const config = deploymentConfig(env);
  assert.equal(config.d1_databases.length, 1);
  assert.equal(config.d1_databases[0].database_id, env.D1_DATABASE_ID);
  assert.equal(config.vars.APP_ENV, "test");
  assert.equal(config.preview_urls, false);
  assert.equal(config.observability.redact_query_string, true);
  assert.equal(config.observability.logs.invocation_logs, false);
  assert.equal(config.observability.traces.enabled, false);
  assert.deepEqual(config.triggers.crons, ["17 * * * *"]);
});
