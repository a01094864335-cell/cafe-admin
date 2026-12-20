import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The shared app uses the existing cafe-admin-test Worker and OAuth origin.
export function liveConfig(databaseId, root = process.cwd()) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(databaseId ?? ""))
    throw new Error(
      "Set D1_DATABASE_ID to the existing cafe-admin-test database UUID",
    );
  return {
    name: "cafe-admin-test",
    main: resolve(root, "src/server/index.ts"),
    compatibility_date: "2026-10-01",
    workers_dev: true,
    preview_urls: false,
    // Keep APP_ENV, APP_ORIGIN and GOOGLE_CLIENT_ID on the Worker.
    keep_vars: true,
    assets: {
      directory: resolve(root, "dist"),
      binding: "ASSETS",
      run_worker_first: ["/api", "/api/*", "/auth", "/auth/*"],
      not_found_handling: "single-page-application",
    },
    d1_databases: [
      {
        binding: "DB",
        database_name: "cafe-admin-test",
        database_id: databaseId,
        migrations_dir: resolve(root, "migrations"),
      },
    ],
    observability: {
      enabled: true,
      redact_query_string: true,
      logs: { enabled: true, invocation_logs: false },
      traces: { enabled: false },
    },
    triggers: { crons: ["17 * * * *", "* * * * *"] },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  if (!process.argv[2]) throw new Error("Output path required");
  await writeFile(
    process.argv[2],
    JSON.stringify(liveConfig(process.env.D1_DATABASE_ID)),
    {
      mode: 0o600,
    },
  );
}
