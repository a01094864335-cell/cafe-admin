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
test("employee tabs, Seoul months, annual and manual rates, persistence and mobile", {timeout:120000}, async t => {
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
    for (const table of ["purchases","expenses"]) {
      const insert = (id, date, item, note="") => stmt(proxy.env.DB,
        "INSERT INTO "+table+"(cafe_id,dataset_id,id,business_date,item,amount,note,created_by,updated_by) VALUES ('a','a-live',?,?,?,4321,?,'u1','u1')",
        id,date,item,note);
      const dec=Array.from({length:103},(_,i)=>insert("sheet-"+String(i).padStart(3,"0"),"2026-12-10","원두-xlsx-"+String(i).padStart(3,"0"),i===0?"=not_a_formula":""));
      await proxy.env.DB.batch(dec.slice(0,55));
      await proxy.env.DB.batch([...dec.slice(55),insert("sheet-old","2026-11-30","원두-지난달-xlsx"),insert("sheet-new","2027-01-01","원두-다음달-xlsx"),insert("sheet-cat","2026-12-20","홍보 포스터-다른분류")]);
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

    const ctx = await session("u1", {width:1360,height:960});
    const page = await ctx.newPage();
    await page.clock.setFixedTime(new Date("2026-12-17T12:00:00Z"));
    const endpoint = origin + "/api/v1/cafes/a/";
    async function post(path, data) {
      const r = await ctx.request.post(endpoint + path, {data,headers:{Origin:origin,"X-CSRF-Token":sessions.u1.csrf,"Idempotency-Key":randomToken()}});
      assert.equal(r.status(),201,await r.text()); return (await r.json()).data;
    }
    const second = await post("employees",{name:"동명이인 직원",hireDate:"2026-01-01"});
    await post("employees", {name:"동명이인 직원",hireDate:"2026-01-01"});
    for (let i=0; i<4; i++) await post("employees", {name:`모바일 가로 스크롤 직원 ${i}`,hireDate:"2026-01-01"});
    for (const [employeeId, businessDate, note] of [["e1","2026-11-10","지난달 기록"],["e1","2026-12-10","이번달 기록"],["e1","2027-01-10","다음해 기록"],[second.id,"2026-12-11","다른 직원 기록"]])
      await post("work-logs", {employeeId,businessDate,startTime:"09:00",endTime:"13:00",breakMinutes:30,note,rateMode:"minimum"});
    for (const [businessDate,note] of [["2026-11-12","이전월 매출"],["2026-12-12","현재월 매출"],["2027-01-12","다음월 매출"]])
      await post("sales",{businessDate,card:1000,note});
    async function download(id) {
      const pending=page.waitForEvent("download");
      await page.locator(id).click();
      const saved=await pending;
      assert.match(saved.suggestedFilename(),/\.xlsx$/);
      const bytes=await readFile(await saved.path());
      assert.equal(bytes.subarray(0,4).toString("hex"),"504b0304");
      return bytes.toString("utf8");
    }
    await page.goto(origin+"/cloud");
    const dashboard=await download("#dashboard-xlsx");
    assert.match(dashboard,/일별 흐름/);
    assert.equal(await page.locator("#dashboard-month").innerText(),"2026년 12월");
    assert.match(dashboard,/2026-12-01/);assert.match(dashboard,/2026-12-31/);
    await page.locator("#dashboard-prev").click();
    const prevDashboard=await download("#dashboard-xlsx");
    assert.match(prevDashboard,/2026-11-01/);assert.match(prevDashboard,/2026-11-30/);
    await page.locator("#dashboard-next").click(); await page.locator("#dashboard-next").click();
    const nextDashboard=await download("#dashboard-xlsx");assert.match(nextDashboard,/2027-01-01/);assert.match(nextDashboard,/2027-01-31/);
    await page.locator("#dashboard-all").click();
    const allDashboard=await download("#dashboard-xlsx");
    assert.match(allDashboard,/2026-11-12/);assert.match(allDashboard,/2026-12-12/);assert.match(allDashboard,/2027-01-12/);
    assert.equal(await page.locator("#dashboard-month").innerText(),"전체 기간");
    await page.locator("#dashboard-month").click();
    await page.locator(".cloud-dashboard .stats").waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.screenshot({path:"/tmp/cafe-dashboard-month-mobile.png",fullPage:true});
    await page.setViewportSize({width:1360,height:960});

    for (const view of ["purchases","expenses"]) {
      await page.locator("[data-view="+view+"]").click();
      assert.equal(await page.locator("#from").inputValue(),"2026-12-01");
      assert.equal(await page.locator("#to").inputValue(),"2026-12-31");
      assert.equal(await page.locator("#from").getAttribute("type"),"hidden");
      assert.equal(await page.locator("#ledger-month").innerText(),"2026년 12월");
      await page.locator("#category-filter").selectOption("원두·음료 재료");
      const current=await download("#ledger-xlsx");
      assert.equal((current.match(/원두-xlsx-/g)||[]).length,103);
      assert.match(current,/t="inlineStr"><is><t xml:space="preserve">=not_a_formula/);
      assert.match(current,/<v>4321<\/v>/);
      assert.doesNotMatch(current,/지난달-xlsx|다음달-xlsx|다른분류/);
      await page.locator("#ledger-prev").click();
      assert.equal(await page.locator("#ledger-month").innerText(),"2026년 11월");
      assert.equal(await page.locator("#from").inputValue(),"2026-11-01");
      assert.equal(await page.locator("#to").inputValue(),"2026-11-30");
      assert.match(await download("#ledger-xlsx"),/지난달-xlsx/);
      await page.locator("#ledger-next").click();
      await page.locator("#ledger-next").click();
      assert.equal(await page.locator("#ledger-month").innerText(),"2027년 1월");
      const january=await download("#ledger-xlsx");
      assert.match(january,/다음달-xlsx/);
      assert.doesNotMatch(january,/지난달-xlsx|원두-xlsx-/);
      await page.locator("#ledger-all").click();
      assert.equal(await page.locator("#ledger-month").innerText(),"전체 기간");
      const all=await download("#ledger-xlsx");
      assert.match(all,/지난달-xlsx/);
      assert.match(all,/다음달-xlsx/);
      await page.locator("#ledger-month").click();
      assert.equal(await page.locator("#from").inputValue(),"2026-12-01");
      assert.equal(await page.locator("#to").inputValue(),"2026-12-31");
    }
    await page.locator('[data-view="sales"]').click();
    let sales=await download("#ledger-xlsx");
    assert.match(sales,/현재월 매출/); assert.doesNotMatch(sales,/이전월 매출|다음월 매출/);
    await page.locator("#ledger-prev").click();
    sales=await download("#ledger-xlsx"); assert.match(sales,/이전월 매출/); assert.doesNotMatch(sales,/현재월 매출|다음월 매출/);
    await page.locator("#ledger-next").click(); await page.locator("#ledger-next").click();
    sales=await download("#ledger-xlsx"); assert.match(sales,/다음월 매출/); assert.doesNotMatch(sales,/현재월 매출|이전월 매출/);
    await page.locator("#ledger-all").click();
    sales=await download("#ledger-xlsx"); assert.match(sales,/이전월 매출/); assert.match(sales,/현재월 매출/); assert.match(sales,/다음월 매출/);
    await page.locator("#ledger-month").click(); assert.equal(await page.locator("#ledger-month").innerText(),"2026년 12월");
    for (const [view,button,expected] of [
      ["sales","#ledger-xlsx",/120000|100000/],["other-incomes","#ledger-xlsx",/기타 수입/],
      ["inventory","#inventory-xlsx",/가상 원두/],["members","#members-xlsx",/owner@example.invalid/],
      ["audit","#audit-xlsx",/변경 이력/],
    ]) {
      await page.locator("[data-view="+view+"]").click();
      // The seeded sales are historical; use the explicit all-period scope.
      if (view === "sales") await page.locator("#ledger-all").click();
      assert.match(await download(button),expected);
    }
    const open = async () => { await page.goto(origin+"/cloud"); await page.locator('[data-view="work"]').click(); await page.locator('[data-employee="e1"]').click(); await page.locator('#work-records').getByText('이번달 기록',{exact:true}).waitFor(); };
    await open();
    const shift=await download("#work-xlsx");
    assert.match(shift,/이번달 기록/);
    assert.doesNotMatch(shift,/다른 직원 기록|지난달 기록/);
    assert.match(await download("#payroll-xlsx"),/급여 계산 상세/);
    assert.equal(await page.locator('#work-month').getAttribute('data-month'),'2026-12');
    assert.equal(await page.locator('#work-records').getByText('지난달 기록').count(),0);
    assert.equal(await page.locator('#work-records').getByText('다른 직원 기록').count(),0);
    await page.locator('#work-all').click();
    await page.locator('#work-records').getByText('지난달 기록',{exact:true}).waitFor();
    await page.locator('#work-records').getByText('다음해 기록',{exact:true}).waitFor();
    assert.equal(await page.locator('#work-month').innerText(),'전체 기간');
    assert.equal(await page.locator('#summary-from').count(),0);
    assert.match(await page.locator('#payroll-period').innerText(),/전체 기간/);
    const fullPayroll=await download("#payroll-xlsx");
    assert.match(fullPayroll,/2026-11-10/); assert.match(fullPayroll,/2026-12-10/); assert.match(fullPayroll,/2027-01-10/);
    await page.locator('#work-month').click();
    await page.locator('#work-prev').click();
    await page.locator('#work-records').getByText('지난달 기록',{exact:true}).waitFor();
    assert.match(await page.locator('#payroll-period').innerText(),/2026-11/);
    const novemberPayroll=await download("#payroll-xlsx"); assert.match(novemberPayroll,/2026-11-10/); assert.doesNotMatch(novemberPayroll,/2026-12-10|2027-01-10/);
    await page.locator('#work-next').click();await page.locator('#work-next').click();
    await page.locator('#work-records').getByText('다음해 기록',{exact:true}).waitFor();
    const januaryPayroll=await download("#payroll-xlsx");assert.match(januaryPayroll,/2027-01-10/);assert.doesNotMatch(januaryPayroll,/2026-11-10|2026-12-10/);
    await page.locator('#work-all').click();
    await page.locator(`[data-employee="${second.id}"]`).click();
    await page.locator('#work-records').getByText('다른 직원 기록',{exact:true}).waitFor();
    assert.equal(await page.locator('#work-records').getByText('이번달 기록').count(),0);
    await page.locator('#work-month').click();
    await page.locator('#work-prev').click(); await page.locator('#work-prev').click();
    await page.getByText('선택한 달의 근무 기록이 없습니다.',{exact:false}).waitFor();
    await page.locator('#work-month').click();
    const work=page.locator('#work-form');
    await work.locator('[name=businessDate]').fill('2026-12-17'); await work.locator('[name=businessDate]').press('Tab');
    assert.equal(await work.locator('[name=hourlyRate]').inputValue(),'10320');
    await work.locator('[name=businessDate]').fill('2027-01-17'); await work.locator('[name=businessDate]').press('Tab');
    assert.equal(await work.locator('[name=hourlyRate]').inputValue(),'10700');
    await work.locator('[name=rateMode]').selectOption('custom'); await work.locator('[name=hourlyRate]').fill('12500');
    await work.locator('[name=businessDate]').fill('2026-12-17'); await work.locator('[name=businessDate]').press('Tab');
    assert.equal(await work.locator('[name=hourlyRate]').inputValue(),'12500');
    const start=work.locator('[name=startTime]'), end=work.locator('[name=endTime]');
    for (const field of [start,end]) {
      assert.equal(await field.getAttribute('type'),'text');
      assert.equal(await field.getAttribute('inputmode'),'numeric');
      await field.fill('2560');
      assert.equal(await field.evaluate(el=>el.checkValidity()),false);
      await field.fill('');
      assert.equal(await field.evaluate(el=>el.checkValidity()),true);
    }
    await start.fill('2400');
    assert.equal(await start.evaluate(el=>el.checkValidity()),false);
    await end.fill('2400');
    assert.equal(await end.evaluate(el=>el.checkValidity()),true);
    await end.fill('24:01');
    assert.equal(await end.evaluate(el=>el.checkValidity()),false);
    await start.fill('0900'); await start.press('Tab');
    assert.equal(await start.inputValue(),'09:00');
    await end.fill('1300');await end.press('Tab');
    assert.equal(await end.inputValue(),'13:00');
    await work.locator('[name=breakMinutes]').fill('30');
    await work.locator('[name=note]').fill('저장 유지 확인'); await work.getByRole('button',{name:'저장',exact:true}).click();
    await page.locator('#work-records').getByText('저장 유지 확인',{exact:true}).waitFor();
    await page.reload(); await page.locator('[data-view=work]').click(); await page.locator(`[data-employee="${second.id}"]`).click();
    const saved=page.locator('#work-records tr').filter({hasText:'저장 유지 확인'});await saved.waitFor();
    assert.match(await saved.innerText(),/12,500원/);assert.match(await saved.innerText(),/43,750원/);
    assert.match(await saved.innerText(),/09:00.*13:00/s);
    await saved.getByRole('button',{name:'수정',exact:true}).click();
    assert.equal(await start.inputValue(),'09:00'); assert.equal(await end.inputValue(),'13:00');
    await start.fill('22:00'); await end.fill('2400');
    await work.locator('[name=breakMinutes]').fill('0');
    await work.getByRole('button',{name:'저장',exact:true}).click();
    await page.waitForFunction(()=>[...document.querySelectorAll('#work-records tr')].some(row=>row.textContent.includes('저장 유지 확인')&&row.textContent.includes('24:00')&&row.textContent.includes('25,000원')));
    await saved.getByRole('button',{name:'수정',exact:true}).click();
    assert.equal(await start.inputValue(),'22:00'); assert.equal(await end.inputValue(),'24:00');
    await end.fill('0200');
    await work.getByRole('button',{name:'저장',exact:true}).click();
    await page.waitForFunction(()=>[...document.querySelectorAll('#work-records tr')].some(row=>row.textContent.includes('저장 유지 확인')&&row.textContent.includes('02:00')&&row.textContent.includes('50,000원')));

    await work.locator('[name=businessDate]').fill('2028-01-01');await work.locator('[name=businessDate]').press('Tab');
    assert.equal(await work.locator('[name=hourlyRate]').inputValue(),'');
    page.once('dialog',d=>d.accept());await page.locator('#work-reset').click();
    await page.locator('#employee-new').click();
    const ef=page.locator('#employee-form'); assert.equal(await ef.locator('[name=hourlyRate]').inputValue(),'10320');
    await ef.locator('[name=rateMode]').selectOption('custom');await ef.locator('[name=hourlyRate]').fill('14000');
    await ef.locator('[name=hireDate]').fill('2027-01-01');await ef.locator('[name=hireDate]').press('Tab');
    assert.equal(await ef.locator('[name=hourlyRate]').inputValue(),'14000');
    page.once('dialog',d=>d.accept());await page.locator('[data-employee="e1"]').click();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('#employee-tabs').evaluate(el=>el.scrollWidth>el.clientWidth),true);
    await page.screenshot({path:'/tmp/cafe-employee-tabs-mobile.png',fullPage:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.setViewportSize({width:1360,height:960});
    await page.screenshot({path:'/tmp/cafe-employee-tabs-desktop.png',fullPage:true});
    await page.clock.setFixedTime(new Date('2026-12-31T15:00:00Z'));
    await page.reload(); await page.locator('[data-view=work]').click();await page.locator('[data-employee="e1"]').click();
    await page.locator('#work-records').getByText('다음해 기록',{exact:true}).waitFor();
    assert.equal(await page.locator('#work-month').getAttribute('data-month'),'2027-01');
    await page.locator("[data-view=purchases]").click();
    assert.equal(await page.locator("#from").inputValue(),"2027-01-01");
    assert.equal(await page.locator("#to").inputValue(),"2027-01-31");
    const nextMonth=await download("#ledger-xlsx");
    assert.match(nextMonth,/다음달-xlsx/);
    assert.doesNotMatch(nextMonth,/원두-xlsx-/);
    await page.locator("[data-view=work]").click();
    await page.locator('[data-employee="e1"]').click();
    await page.locator('#work-records').getByText('다음해 기록',{exact:true}).waitFor();
    assert.equal(await page.locator('#work-records').getByText('이번달 기록').count(),0);
    await ctx.close();

});
