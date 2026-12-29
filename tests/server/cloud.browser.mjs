import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { getPlatformProxy, unstable_dev } from "wrangler";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { migrate, seed, stmt } from "./helpers.mjs";
import { randomToken, hash } from "../../src/server/auth/crypto.ts";

async function freePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  return port;
}
test(
  "new users create isolated cafes; shared sales, staff roles, dirty input and mobile layout work",
  { timeout: 120000 },
  async (t) => {
    const persistTo = await mkdtemp(join(tmpdir(), "cafe-w08-browser-"));
    const proxy = await getPlatformProxy({
      configPath: "wrangler.toml",
      persist: { path: join(persistTo, "v3") },
      remoteBindings: false,
    });
    await migrate(proxy.env.DB);
    await seed(proxy.env.DB);
    const sessions = {};
    for (const id of ["u1", "u2", "u3"]) {
      const token = randomToken(),
        csrf = randomToken();
      sessions[id] = { token, csrf };
      await stmt(
        proxy.env.DB,
        "INSERT INTO sessions(token_hash,user_id,csrf_hash,expires_at) VALUES (?,?,?,?)",
        await hash(token),
        id,
        await hash(csrf),
        new Date(Date.now() + 86400000).toISOString(),
      ).run();
    }
    await proxy.dispose();
    const port = await freePort(),
      origin = `https://127.0.0.1:${port}`;
    const worker = await unstable_dev("src/server/index.ts", {
      config: "wrangler.toml",
      local: true,
      localProtocol: "https",
      ip: "127.0.0.1",
      port,
      inspectorPort: 0,
      persistTo,
      vars: {
        APP_ORIGIN: origin,
        INVITATION_TOKEN_KEY: randomToken(),
      },
      logLevel: "error",
      experimental: {
        disableExperimentalWarning: true,
        disableDevRegistry: true,
        watch: false,
      },
    });
    let browser;
    t.after(async () => {
      await browser?.close();
      await worker.stop();
      await rm(persistTo, { recursive: true, force: true });
    });
    browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE || undefined,
      ...(process.env.PLAYWRIGHT_EXECUTABLE ? {args:["--ignore-certificate-errors"]} : {}),
    });
    async function session(user, viewport) {
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        viewport,
      });
      await context.addCookies([
        {
          name: "__Host-session",
          value: sessions[user].token,
          url: origin,
          secure: true,
          httpOnly: true,
          sameSite: "Lax",
        },
        {
          name: "__Host-csrf",
          value: sessions[user].csrf,
          url: origin,
          secure: true,
          sameSite: "Lax",
        },
      ]);
      return context;
    }
    const a = await session("u1", { width: 1360, height: 950 }),
      b = await session("u2", { width: 1360, height: 950 });
    const newcomerContext = await session("u3", { width: 1360, height: 950 });
    const newcomer = await newcomerContext.newPage();
    await newcomer.goto(origin + "/cloud.html");
    await newcomer
      .getByText("아직 참여한 카페가 없습니다", { exact: true })
      .waitFor();
    await newcomer
      .getByText("카페 만들기로 내 카페를 시작하거나", { exact: false })
      .waitFor();
    newcomer.once("dialog", (d) => d.accept("새 사용자 카페"));
    await newcomer
      .getByRole("button", { name: "카페 만들기", exact: true })
      .click();
    await newcomer.locator(".cloud-dashboard .stats").waitFor();
    await newcomer.getByText("아직 흐름을 그릴 기록이 없어요.").waitFor();
    await newcomer.locator("#dashboard-record").click();
    await newcomer.getByRole("dialog").waitFor();
    assert.equal(await newcomer.locator("[data-record]").count(), 6);
    await newcomer.keyboard.press("Escape");
    await newcomer.getByRole("dialog").waitFor({ state: "hidden" });
    await newcomer.locator("#dashboard-record").click();
    await newcomer.locator('[data-record="sales"]').click();
    await newcomer.locator("#sale-form").waitFor();
    await newcomer.locator("#sale-form").waitFor();
    const newcomerCafe = await newcomer.locator("#cafe").inputValue();
    assert.ok(newcomerCafe);
    assert.equal(await newcomer.locator("#cafe option").count(), 2);
    assert.equal(
      await newcomer.locator("#cafe option:checked").innerText(),
      "새 사용자 카페",
    );
    assert.equal(
      (await newcomerContext.request.get(origin + "/api/v1/cafes/a")).status(),
      404,
    );
    assert.equal(
      (await a.request.get(origin + `/api/v1/cafes/${newcomerCafe}`)).status(),
      404,
    );
    assert.equal(
      (
        await b.request.get(origin + `/api/v1/cafes/${newcomerCafe}/sales`)
      ).status(),
      404,
    );
    await newcomer.screenshot({
      path: "/tmp/cafe-any-user-create.png",
      fullPage: true,
    });
    await newcomerContext.close();
    const owner = await a.newPage(),
      admin = await b.newPage();
    await owner.goto(origin + "/cloud.html");
    await admin.goto(origin + "/cloud.html");
    for (const page of [owner, admin]) {
      await page.locator(".cloud-dashboard .stats").waitFor();
      await page.locator("[data-view=sales]").click();
    }
    await owner
      .locator("#sale-form")
      .waitFor({ timeout: 10000 })
      .catch(async (e) => {
        throw Error(
          (await owner.locator("body").innerText()) + " " + e.message,
        );
      });
    await admin.locator("#sale-form").waitFor();
    const saleMonth = new Date().toLocaleDateString("sv-SE", {
      timeZone: "Asia/Seoul",
    }).slice(0, 7);
    const [year, month] = saleMonth.split("-").map(Number);
    const saleLastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (const page of [owner, admin]) {
      assert.equal(await page.locator("#from").inputValue(), saleMonth + "-01");
      assert.equal(await page.locator("#to").inputValue(), saleMonth + "-" + saleLastDay);
      await page.locator("#ledger-all").click();
      assert.equal(await page.locator("#from").inputValue(), "");
      assert.equal(await page.locator("#to").inputValue(), "");
    }
    await owner.locator("[name=businessDate]").fill("2026-10-08");
    await owner.locator("[name=card]").fill("12345");
    await owner.locator("[name=cash]").fill("0");
    await owner.locator("[name=note]").fill("두 브라우저 공유 검증");
    await owner.getByRole("button", { name: "저장", exact: true }).click();
    await owner
      .getByRole("row")
      .filter({ hasText: "두 브라우저 공유 검증" })
      .waitFor();
    await admin.getByRole("button", { name: "새로고침" }).click();
    await admin
      .getByRole("row")
      .filter({ hasText: "두 브라우저 공유 검증" })
      .waitFor();
    assert.match(await admin.locator("#records").innerText(), /12,345원/);
    const salesRow = admin.getByRole("row").filter({ hasText: "두 브라우저 공유 검증" });
    const salesExport = async () => {
      await admin.waitForFunction(() => !document.querySelector("#ledger-xlsx").disabled);
      const [download] = await Promise.all([
        admin.waitForEvent("download"),
        admin.locator("#ledger-xlsx").click(),
      ]);
      return readFile(await download.path());
    };
    assert.ok((await salesExport()).includes(Buffer.from("두 브라우저 공유 검증")));
    await admin.locator("#ledger-month").click();
    assert.equal(await admin.locator("#from").inputValue(), saleMonth + "-01");
    const monthlySales = await salesExport();
    assert.equal(monthlySales.includes(Buffer.from("두 브라우저 공유 검증")), saleMonth === "2026-10");
    assert.equal(await salesRow.count(), saleMonth === "2026-10" ? 1 : 0);
    await admin.locator("#ledger-all").click();
    await salesRow.waitFor();
    await owner.locator("[name=note]").fill("저장 전 입력");
    owner.once("dialog", (d) => d.dismiss());
    await owner.locator("#cafe").selectOption("b");
    assert.equal(await owner.locator("#cafe").inputValue(), "a");
    assert.equal(
      await owner.locator("[name=note]").inputValue(),
      "저장 전 입력",
    );
    owner.once("dialog", (d) => d.accept());
    await owner.locator("#cafe").selectOption("b");
    await owner.getByText("직원 권한으로 참여 중입니다").waitFor();
    assert.equal(await owner.locator("#sale-form").count(), 0);
    const denied = await a.request.get(origin + "/api/v1/cafes/b/sales");
    assert.equal(denied.status(), 403);

    // Owner creates an empty cafe, imports the synthetic legacy backup, and
    // downloads a native snapshot with the same totals.
    await owner.locator("#create-cafe").waitFor();
    owner.once("dialog", (d) => d.accept("브라우저 이전 카페"));
    await owner.locator("#create-cafe").click();
    await owner.waitForFunction(() =>
      [...document.querySelectorAll("#cafe option")].some(
        (o) => o.textContent === "브라우저 이전 카페",
      ),
    );
    await owner.locator("#cafe").selectOption({ label: "브라우저 이전 카페" });
    await owner.locator("[data-view=transfer]").click();
    await owner
      .locator("#import-file")
      .setInputFiles(
        fileURLToPath(new URL("../fixtures/legacy-v2.json", import.meta.url)),
      );
    await owner.getByText("업로드 전 미리보기", { exact: false }).waitFor();
    await owner.locator("#import-start").click();
    await owner.getByText("서버 검증 결과 · 원본과 일치").waitFor();
    owner.once("dialog", (d) => d.accept());
    await owner.locator("#import-commit").click();
    await owner.getByText("장부에 적용했습니다.", { exact: true }).waitFor();
    await owner.locator("[data-view=dashboard]").click();
    await owner.clock.setFixedTime(new Date("2026-10-17T12:00:00Z"));
    await owner.locator("#dashboard-month").click();
    assert.equal(await owner.locator("#dashboard-month").innerText(),"2026년 10월");
    assert.equal(await owner.locator("#dashboard-period input[type=date]").count(),0);
    await owner.locator(".stat-value").filter({ hasText: "110,000" }).waitFor();
    await owner.locator(".flow-chart svg").waitFor();
    assert.match(await owner.locator(".insight-row").innerText(), /3건의 구매/);
    await owner.locator('[data-tab="shift"]').click();
    assert.equal(await owner.locator("#dashboard-ledger tbody tr").count(), 2);
    await owner.locator('[data-tab="sale"]').click();
    assert.equal(await owner.locator("#dashboard-ledger tbody tr").count(), 4);
    await owner.locator("#dashboard-all").click();
    await owner.locator(".stat-value").filter({hasText:"110,000"}).waitFor();
    assert.equal(await owner.locator("#dashboard-month").innerText(),"전체 기간");
    await owner.locator("#dashboard-month").click();
    await owner.locator("#dashboard-prev").click();
    assert.equal(await owner.locator("#dashboard-month").innerText(),"2026년 9월");
    await owner.locator(".stat-value").first().waitFor();
    assert.equal(await owner.locator(".stat-value").first().innerText(),"—");
    await owner.locator("#dashboard-next").click();
    await owner.locator(".stat-value").filter({hasText:"110,000"}).waitFor();
    await owner.locator(".flow-chart svg").waitFor();
    await owner.screenshot({
      path: "/tmp/cafe-dashboard-desktop.png",
      fullPage: true,
    });
    await owner.clock.setFixedTime(new Date());
    await owner.locator("[data-view=transfer]").click();
    await owner.getByRole("button", { name: "구글 시트 만들고 연결", exact: true }).waitFor();
    await owner.getByText("아직 연결된 시트가 없습니다.", { exact: false }).waitFor();
    assert.equal(await owner.locator("#google-sheet-open").isVisible(), false);
    await owner.locator("#export-start").click();
    await owner.locator("#download-backup").waitFor();
    const downloaded = owner.waitForEvent("download");
    await owner.locator("#download-backup").click();
    const saved = await downloaded,
      backup = JSON.parse(await readFile(await saved.path(), "utf8"));
    assert.equal(backup.version, 3);
    assert.equal(backup.summary.sales.total, 110000);
    assert.equal(backup.tables.sales.length, 4);
    assert.equal(backup.tables.work_logs.length, 2);
    assert.equal("linked_user_id" in backup.tables.employees[0], false);
    await owner.locator("#sheet-start").click();
    await owner.getByRole("link", { name: "엑셀 시트 내려받기", exact: true }).waitFor();
    const sheetDownload = owner.waitForEvent("download");
    await owner.locator("#download-backup").click();
    const sheetSaved = await sheetDownload;
    assert.match(sheetSaved.suggestedFilename(), /\.xlsx$/);
    const sheetBytes = await readFile(await sheetSaved.path());
    assert.equal(sheetBytes.readUInt32LE(0), 0x04034b50);
    assert.ok(sheetBytes.includes(Buffer.from("매출")));
    assert.equal((await owner.evaluate(async () => (await fetch('/api/v1/cafes/' + document.querySelector('#cafe').value + '/exports')).json())).data.length, 0);

    await owner.screenshot({
      path: "/tmp/cafe-transfer-desktop.png",
      fullPage: true,
    });

    const errors = [];
    admin.on("pageerror", (e) => errors.push(e.message));
    await admin.locator("[data-view=purchases]").click();
    await admin.locator("#ledger-all").click();
    await admin.locator("#sale-form [name=businessDate]").fill("2026-10-09");
    await admin.locator("[name=item]").fill("브라우저 매입");
    await admin.locator("[name=amount]").fill("5000");
    await admin.locator("#sale-form button[type=submit]").click();
    await admin.getByRole("row").filter({ hasText: "브라우저 매입" }).waitFor();
    await admin.locator("[data-view=inventory]").click();
    await admin.locator("#inventory-form [name=name]").fill("검증 원두");
    await admin.locator("#inventory-form [name=unit]").fill("kg");
    await admin.locator("#inventory-form [name=quantity]").fill("2.5");
    await admin.locator("#inventory-form button").first().click();
    await admin.getByRole("row").filter({ hasText: "검증 원두" }).waitFor();
    // A rejected write must preserve both visible error and input; manual retry
    // reuses its idempotency key instead of silently creating another command.
    const inventoryKeys = [];
    await admin.route("**/api/v1/cafes/a/inventory/items", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      inventoryKeys.push(route.request().headers()["idempotency-key"]);
      if (inventoryKeys.length === 1)
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL_ERROR" } }),
        });
      return route.continue();
    });
    await admin
      .locator("#inventory-form [name=name]")
      .fill("실패 후 재시도 품목");
    await admin.locator("#inventory-form [name=unit]").fill("개");
    await admin.locator("#inventory-form button").first().click();
    await admin.locator("#status.error").waitFor();
    assert.equal(
      await admin.locator("#inventory-form [name=name]").inputValue(),
      "실패 후 재시도 품목",
    );
    await admin.locator("#inventory-form button").first().click();
    await admin
      .getByRole("row")
      .filter({ hasText: "실패 후 재시도 품목" })
      .waitFor();
    assert.equal(inventoryKeys.length, 2);
    assert.equal(inventoryKeys[0], inventoryKeys[1]);
    await admin.unroute("**/api/v1/cafes/a/inventory/items");
    await admin.locator("[data-view=work]").click();
    await admin.waitForFunction(
      () => document.querySelectorAll("#employee-tabs [role=tab]").length > 0,
    );
    await admin.locator("#work-scorecards .scorecard").first().waitFor();
    await admin.locator("#payroll-scorecards .scorecard").first().waitFor();
    await admin.locator("#employee-new").click();
    await admin.locator("#employee-form [name=rateMode]").selectOption("custom");
    await admin.locator("#employee-form [name=hourlyRate]").fill("10320");
    await admin.locator("#employee-form [name=weeklyHours]").fill("20");
    await admin.locator("#employee-form [name=firstWeek]").fill("2026-10-01");
    await admin.locator("#employee-form [name=holidayDay]").selectOption("일");
    await admin.locator("#employee-form [name=name]").fill("브라우저 직원");
    await admin.locator("#employee-form [name=hireDate]").fill("2026-10-01");
    await admin.locator("#employee-form button").first().click();
    await admin
      .waitForFunction(
        () =>
          document.querySelector('#employee-tabs [aria-selected="true"]')?.textContent === "브라우저 직원",
        {},
        { timeout: 10000 },
      )
      .catch(async (e) => {
        throw Error(
          (await admin.locator("body").innerText()) + " " + e.message,
        );
      });
    await admin.locator("#work-form [name=businessDate]").fill("2026-10-09");
    await admin.locator("#work-form [name=startTime]").fill("09:00");
    await admin.locator("#work-form [name=endTime]").fill("13:00");
    await admin.locator("#work-form button").first().click();
    await admin.locator("#work-all").click();
    await admin.getByRole("row").filter({ hasText: "2026-10-09" }).waitFor();
    let releaseOldSettings, sawOldSettings;
    const oldSettingsArrived = new Promise((resolve) => {
      sawOldSettings = resolve;
    });
    const holdOldSettings = new Promise((resolve) => {
      releaseOldSettings = resolve;
    });
    await admin.route(
      "**/api/v1/cafes/a/employees/e1/payroll-settings",
      async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        sawOldSettings();
        await holdOldSettings;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: [
              {
                id: "stale-setting",
                effectiveFrom: "1999-01-01",
                effectiveTo: null,
              },
            ],
            nextCursor: null,
          }),
        });
      },
    );
    await admin.locator("[data-view=work]").click();
    await admin
      .locator("#payroll-employee option")
      .filter({ hasText: "브라우저 직원" })
      .waitFor({ state: "attached" });
    await admin.locator('[data-employee="e1"]').click();
    await oldSettingsArrived;
    await admin.getByRole("tab", {name:"브라우저 직원",exact:true}).click();
    const oldSettingsResponse = admin.waitForResponse((response) =>
      response.url().endsWith("/employees/e1/payroll-settings"),
    );
    releaseOldSettings();
    await oldSettingsResponse;
    await admin.locator("#settings-list [data-setting]").waitFor();
    assert.equal(
      await admin.locator('[data-setting="stale-setting"]').count(),
      0,
    );
    await admin.unroute("**/api/v1/cafes/a/employees/e1/payroll-settings");
    await admin.locator("#settings-list [data-setting]").first().click();
    await admin.locator("#settings-form [name=firstWeek]").fill("2026-10-05");
    await admin.locator("#settings-form [name=holidayDay]").selectOption("일");
    await admin.locator("#settings-form [name=rates]").fill('{"2026":10000}');
    await admin.locator("#settings-form button").first().click();
    await admin.locator("[data-setting]").first().waitFor();
    await admin.locator("[data-view=members]").click();
    await admin
      .locator("#invite-form [name=email]")
      .fill("staff@example.invalid");
    await admin.locator("#invite-form button").click();
    await admin.locator("#invite-result input").waitFor();
    assert.match(
      await admin.locator("#invite-result input").inputValue(),
      /#invite=[A-Za-z0-9_-]{43}$/,
    );
    await admin.locator("#cancel-invite").click();
    await admin.getByText("초대를 취소했습니다.").waitFor();
    await admin.locator("[data-view=sales]").click();
    await admin.locator("#sale-form").waitFor();
    await admin.locator("#ledger-all").click();
    assert.deepEqual(errors, []);
    const deleteKeys = [];
    await admin.route("**/api/v1/cafes/a/sales/*", async (route) => {
      if (route.request().method() !== "DELETE") return route.continue();
      deleteKeys.push(route.request().headers()["idempotency-key"]);
      if (deleteKeys.length === 1) {
        await route.fetch();
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL_ERROR" } }),
        });
      }
      return route.continue();
    });
    const deletedRow = admin
      .getByRole("row")
      .filter({ hasText: "두 브라우저 공유 검증" });
    admin.once("dialog", (d) => d.accept());
    await deletedRow.getByRole("button", { name: "삭제" }).click();
    await admin.locator("#status.error").waitFor();
    admin.once("dialog", (d) => d.accept());
    await deletedRow.getByRole("button", { name: "삭제" }).click();
    await deletedRow.waitFor({ state: "detached" });
    assert.equal(deleteKeys.length, 2);
    assert.equal(deleteKeys[0], deleteKeys[1]);
    await admin.unroute("**/api/v1/cafes/a/sales/*");
    await admin.locator("[data-view=audit]").click();
    await admin.locator("#audit-rows").getByText("매출 · 삭제").waitFor();
    await admin.screenshot({
      path: "/tmp/cafe-operations-desktop.png",
      fullPage: true,
    });
    await admin.locator("[data-view=sales]").click();
    await admin.screenshot({
      path: "/tmp/cafe-cloud-desktop.png",
      fullPage: true,
    });
    const mobile = await session("u2", { width: 390, height: 844 }),
      phone = await mobile.newPage();
    await phone.goto(origin + "/cloud.html");
    await phone.locator(".cloud-dashboard .stats").waitFor();
    await phone.screenshot({
      path: "/tmp/cafe-dashboard-mobile.png",
      fullPage: true,
    });
    assert.equal(
      await phone.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    await phone.locator("[data-view=sales]").click();
    await phone.locator("#sale-form").waitFor();
    await phone.locator("#list-scorecards .scorecard").first().waitFor();
    assert.equal(await phone.locator("#list-scorecards .scorecard").count(), 7);
    await phone.screenshot({
      path: "/tmp/cafe-cloud-mobile.png",
      fullPage: true,
    });
    assert.equal(
      await phone.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
  },
);
