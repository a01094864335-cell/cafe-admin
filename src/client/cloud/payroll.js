import { exportButton, bindExport, rangeName, tab as sheetTab } from "./screen-export.js";
import { minimumWage, seoulDate, monthRange } from "../../shared/minimum-wage.js";
import { scorecards } from "./scorecards.js";
export function payrollScreen({
  root,
  cafe,
  api,
  escape,
  status,
  valid,
  dirty,
  canLeave,
  dashboard = false,
  embedded = false,
  period = null,
}) {
  const base = `/api/v1/cafes/${cafe.id}/`,
    today = seoulDate();
  let saving = false,
    retry = null,
    selected = "",
    settings = [],
    editing = null;
  const input = (name, label, type = "text", value = "", extra = "") =>
    `<label>${label}<input name="${name}" type="${type}" value="${value}" ${extra}></label>`;
  root.innerHTML = `<section class="card"><h2>${dashboard ? "카페 손익" : "급여 집계"}</h2><div class="filters">${embedded ? '<p id="payroll-period" class="period-caption" aria-live="polite"></p>' : `<label>시작일<input id="summary-from" type="date" value="${today.slice(0, 7)}-01"></label><label>종료일<input id="summary-to" type="date" value="${monthRange(today)[1]}"></label>`}<label>정렬<select id="payroll-sort"><option value="newest">최근일</option><option value="oldest">최초일</option><option value="highest">최고액</option><option value="lowest">최소액</option></select></label><button id="summary-refresh" class="secondary">조회</button></div><div id="payroll-scorecards" aria-live="polite"></div><div id="summary"></div></section>${dashboard ? "" : `<section class="card"><h2>직원별 급여 설정</h2><label ${embedded ? "hidden" : ""}>직원<select id="payroll-employee"></select></label><p>급여 기준은 적용 기간별로 관리합니다. 설정이 없거나 확인되지 않은 항목은 미확정으로 표시합니다.</p><div id="settings-list"></div><form id="settings-form">${input("effectiveFrom", "적용 시작일", "date", today, "required")}${input("effectiveTo", "적용 종료일", "date")}${input("firstWeek", "첫 주 시작일", "date")}${input("weeklyHours", "주 약정 시간", "number", "20", 'min="0" step="0.01" required')}<label>주휴일<select name="holidayDay"><option value="">미설정</option>${["일", "월", "화", "수", "목", "금", "토"].map((d) => `<option>${d}</option>`).join("")}</select></label>${input("normalDays", "통상 근로 일수", "number", "5", 'min="0.01" max="7" step="0.01" required')}${input("calculationStart", "계산 시작일", "date", today.slice(0, 4) + "-01-01", "required")}${input("calculationEnd", "계산 종료일", "date", today.slice(0, 4) + "-12-31", "required")}<label>시급 입력 방식<select name="rateMode"><option value="minimum">최저시급 기본값</option><option value="custom">직접 입력 · 저장된 시급</option></select></label><label class="wide">연도별 시급(원)<textarea name="rates" rows="3" required placeholder='{"2026":10000}'>${escape(JSON.stringify({ [today.slice(0, 4)]: minimumWage(today) }))}</textarea></label><div class="form-actions"><button>설정 저장</button><button type="button" id="settings-new" class="secondary">새 기간</button></div></form></section><section class="card"><h2>주별 확인</h2><form id="weekly-form">${input("week", "주 시작일", "date", "", "required")}${input("agreedHours", "약정 시간(빈칸=설정값)", "number", "", 'min="0" step="0.01"')}<label>확인<select name="confirmation">${["미확인", "개근·재직 확인", "결근", "검토필요"].map((v) => `<option>${v}</option>`).join("")}</select></label>${input("note", "메모")}<button type="button" id="weekly-load" class="secondary">불러오기</button><button>확인 저장</button></form></section><section class="card"><h2>월별 기타 수당</h2><form id="extra-form">${input("month", "대상 월", "month", today.slice(0, 7), "required")}${input("amount", "수당(원)", "number", "", 'step="1"')}<button type="button" id="extra-load" class="secondary">불러오기</button><button>수당 저장</button></form></section>`}`;
  let read=0,snapshot=null;
  const criteria=()=>embedded
    ? (period?.all ? {all:true,from:"",to:""} : {all:false,from:period.from,to:period.to})
    : {all:false,from:root.querySelector("#summary-from").value,to:root.querySelector("#summary-to").value};
  if (!dashboard) root.querySelector("#summary-refresh").insertAdjacentHTML("afterend",exportButton("payroll-xlsx"));
  const button=root.querySelector("#payroll-xlsx");
  if (button) {
    button.disabled=true;
    bindExport(button,{valid,status,prepare:()=>{
      const s=snapshot;
      if (!s || s.employee!==selected || s.criteria!==JSON.stringify(criteria()))
        throw Error("직원과 기간을 먼저 조회해 주세요.");
      const em=s.rows;
      return {name:"급여 집계_"+(em[0]?.name || "직원")+"_"+rangeName(s.all?"":s.from,s.all?"":s.to),sheets:[
        sheetTab("급여 집계",["직원","시작일","종료일","기본급","주휴수당","기타 수당","세전 합계","상태"],em,
          e=>[e.name,s.from,s.to,e.base,e.holiday,e.extra,e.total,e.pending?"미확정":"확인됨"]),
        {name:"급여 계산 상세",rows:[["직원","근무일","근무시간","기본급","비고"],...em.flatMap(e=>e.work.map(w=>[e.name,w.businessDate,w.hours,w.base,w.notice]))]},
        {name:"주별 확인",rows:[["직원","주 시작일","상태","주휴수당"],...em.flatMap(e=>e.weekly.map(w=>[e.name,w.date,w.status,w.amount]))]},
      ]};
    }});
  }
  async function refresh() {
    snapshot=null;
    if (button) {button.disabled=true;button.clearExport();}
    const ticket = ++read;
    const scope=criteria();
    if (embedded) {
      root.querySelector("#payroll-period").textContent=scope.all?"전체 기간 · 근무 내역과 동일한 기준":period.month+" 급여 집계 · 근무 내역과 동일한 기준";
      root.querySelector("#summary").replaceChildren();
      root.querySelector("#payroll-scorecards").replaceChildren();
    }
    if (!dashboard && !selected) { root.querySelector("#summary").innerHTML = '<p class="empty">직원을 추가하고 선택해 주세요.</p>'; return; }
    try {
      const {from,to}=scope,
        query=scope.all ? "all=1&employeeId="+encodeURIComponent(selected) : `from=${from}&to=${to}`,
        r = (
          await api(
            base +
              (dashboard ? "dashboard" : "payroll") +
              "?"+query,
          )
        ).data;
      if (!valid() || ticket !== read) return;
      if (!dashboard) {
        r.employees = r.employees.filter(e => e.employeeId === selected);
        r.total = r.employees.reduce((sum, e) => sum + e.total, 0);
        r.pending = r.employees.some(e => e.pending);
      }
      const sort = root.querySelector("#payroll-sort").value;
      if (r.employees) {
        const workDate = (employee, first) => employee.work.map(w => w.businessDate).sort()[first ? 0 : employee.work.length - 1] ?? (first ? "9999-12-31" : "0000-01-01");
        r.employees.sort((a,b) => sort === "highest" ? b.total-a.total : sort === "lowest" ? a.total-b.total : sort === "oldest" ? workDate(a,true).localeCompare(workDate(b,true)) : workDate(b,false).localeCompare(workDate(a,false)));
        for (const employee of r.employees) {
          employee.work.sort((a,b) => sort === "highest" ? (b.base ?? -Infinity)-(a.base ?? -Infinity) : sort === "lowest" ? (a.base ?? Infinity)-(b.base ?? Infinity) : sort === "oldest" ? a.businessDate.localeCompare(b.businessDate) : b.businessDate.localeCompare(a.businessDate));
          employee.weekly.sort((a,b) => b.date.localeCompare(a.date));
        }
      }
      if(r.employees) scorecards(root.querySelector("#payroll-scorecards"),[
        {label:"세전 급여 합계",value:r.total,unit:"원",hint:r.pending ? "미확정 항목 있음 · 입력분 합산" : "입력된 급여 기준"},
        {label:"기본급",value:r.employees.reduce((s,e)=>s+e.base,0),unit:"원"},
        {label:"주휴수당",value:r.employees.reduce((s,e)=>s+e.holiday,0),unit:"원"},
        {label:"기타 수당",value:r.employees.reduce((s,e)=>s+e.extra,0),unit:"원"},
        {label:"집계 직원",value:r.employees.length,unit:"명"},
        {label:"미확정 직원",value:r.employees.filter(e=>e.pending).length,unit:"명"},
      ]);
      const out = root.querySelector("#summary");
      out.innerHTML = dashboard
        ? `<div class="summary-grid">${Object.entries({
            매출: r.revenue,
            "기타 수입": r.other,
            매입: r.purchases,
            비용: r.expenses,
            인건비: r.wages,
            손익: r.profit,
          })
            .map(
              ([k, v]) =>
                `<div><span>${k}</span><strong>${v.toLocaleString("ko-KR")}원</strong></div>`,
            )
            .join("")}</div>`
        : `<div class="table-scroll"><table><thead><tr><th>직원</th><th>기본급</th><th>주휴</th><th>기타</th><th>합계</th><th>확인</th></tr></thead><tbody>${r.employees.map((e) => `<tr><td>${escape(e.name)}</td>${["base", "holiday", "extra", "total"].map((k) => `<td>${e[k].toLocaleString("ko-KR")}원</td>`).join("")}<td>${e.pending ? "미확정" : "확인됨"} · 안내 ${e.notices}건</td></tr>`).join("")}</tbody></table></div>`;
      out.insertAdjacentHTML(
        "beforeend",
        `<p>${r.pending ? "미확정 급여가 있어 합계 확인이 필요합니다." : "입력된 기준의 집계입니다."}</p>`,
      );
      if (!dashboard)
        for (const e of r.employees)
          out.insertAdjacentHTML(
            "beforeend",
            `<details><summary>${escape(e.name)} 계산 상세</summary><ul>${e.work.map((w) => `<li>${w.businessDate} · ${w.hours ?? "미입력"}시간 · ${w.base ?? "미확정"}원 · ${escape(w.notice)}</li>`).join("")}${e.weekly.map((w) => `<li>${w.date} 주 · ${escape(w.status)} · ${w.amount ?? "미확정"}원</li>`).join("")}</ul></details>`,
          );
      if (button) {
        snapshot={employee:selected,from:r.from,to:r.to,all:scope.all,criteria:JSON.stringify(scope),rows:r.employees};
        button.disabled=false;
      }
      status("선택 기간의 최신 집계입니다.");
    } catch (e) {
      if (valid() && ticket === read) {
        root.querySelector("#payroll-scorecards")?.replaceChildren();
        if (["FORBIDDEN", "NOT_FOUND", "UNAUTHENTICATED"].includes(e.code))
          { root.querySelector("#summary").replaceChildren(); root.querySelector("#payroll-scorecards").replaceChildren(); }
        status(e.message, true);
      }
    }
  }
  root.querySelector("#payroll-sort").onchange = refresh;
  root.querySelector("#summary-refresh").onclick = refresh;
  if (!dashboard) {
    const form = root.querySelector("#settings-form"),
      weekly = root.querySelector("#weekly-form"),
      extra = root.querySelector("#extra-form");
    let weekVersion = null,
      weekIdentity = "",
      extraVersion = null,
      extraIdentity = "";
    let settingsRead = 0;
    const employeePath = () => base + "employees/" + selected + "/";
    async function loadSettings() {
      const ticket = ++settingsRead,
        employee = selected;
      let cursor = null,
        loaded = [];
      do {
        const r = await api(
          base +
            "employees/" +
            employee +
            "/" +
            "payroll-settings" +
            (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
        );
        if (!valid() || ticket !== settingsRead || employee !== selected)
          return;
        loaded.push(...r.data);
        cursor = r.nextCursor;
      } while (cursor && valid());
      if (!valid() || ticket !== settingsRead || employee !== selected) return;
      settings = loaded.sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
      root.querySelector("#settings-list").innerHTML =
        settings
          .map(
            (s) =>
              `<button class="secondary" type="button" data-setting="${s.id}">${s.effectiveFrom} ~ ${s.effectiveTo ?? "계속"}</button>`,
          )
          .join(" ") || "<p>저장된 설정이 없습니다.</p>";
      root.querySelectorAll("[data-setting]").forEach(
        (b) =>
          (b.onclick = () => {
            if (!canLeave()) return;
            editing = settings.find((s) => s.id === b.dataset.setting);
            for (const el of form.elements)
              if (el.name)
                el.value =
                  el.name === "rates"
                    ? JSON.stringify(editing.rates)
                    : (editing[el.name] ?? "");
            form.elements.rateMode.value = "custom";
            dirty(true);
          }),
      );
    }
    async function write(path, method, data) {
      const signature = JSON.stringify([path, method, data]);
      if (retry?.signature !== signature)
        retry = { signature, key: crypto.randomUUID() };
      return api(path, { method, data, key: retry.key });
    }
    async function save(path, data, onDone) {
      if (saving || !selected) return;
      saving = true;
      try {
        await write(
          path,
          path.includes("payroll-settings") ? "PATCH" : "PUT",
          data,
        );
        retry = null;
        dirty(false);
        if (valid()) {
          await onDone();
          await refresh();
        }
      } catch (e) {
        if (valid()) status(e.message, true);
      } finally {
        saving = false;
      }
    }
    for (const f of [form, weekly, extra]) f.oninput = () => dirty(true);
    const defaultRate = () => {
      if (form.elements.rateMode.value !== "minimum" || editing) return;
      const date = form.elements.effectiveFrom.value;
      form.elements.rates.value = JSON.stringify({[date.slice(0,4)]: minimumWage(date)});
    };
    form.elements.effectiveFrom.onchange = defaultRate;
    form.elements.rateMode.onchange = defaultRate;
    form.elements.rates.oninput = () => { form.elements.rateMode.value = "custom"; dirty(true); };
    root.querySelector("#settings-new").onclick = () => {
      if (!canLeave()) return;
      editing = null;
      form.reset();
      dirty(false);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      delete data.rateMode;
      for (const k of ["weeklyHours", "normalDays"]) data[k] = Number(data[k]);
      for (const k of ["effectiveTo", "firstWeek"]) data[k] ||= null;
      try {
        data.rates = JSON.parse(data.rates);
      } catch {
        status(
          '시급은 연도와 금액으로 입력해 주세요. 예: {"2026":10000}',
          true,
        );
        return;
      }
      if (editing) {
        data.id = editing.id;
        data.expectedVersion = editing.version;
      }
      save(employeePath() + "payroll-settings", data, async () => {
        editing = null;
        form.reset();
        await loadSettings();
      });
    };
    async function loadWeek() {
      const value = weekly.elements.week.value;
      if (!value) return;
      const identity = selected + ":" + value,
        r = (await api(employeePath() + "weekly-confirmations/" + value)).data;
      if (!valid() || identity !== selected + ":" + weekly.elements.week.value)
        return;
      weekIdentity = identity;
      weekVersion = r?.version ?? null;
      weekly.elements.agreedHours.value = r?.agreedHours ?? "";
      weekly.elements.confirmation.value = r?.confirmation ?? "미확인";
      weekly.elements.note.value = r?.note ?? "";
      dirty(false);
    }
    async function loadExtra() {
      const value = extra.elements.month.value;
      if (!value) return;
      const identity = selected + ":" + value,
        r = (await api(employeePath() + "payroll-extras/" + value)).data;
      if (!valid() || identity !== selected + ":" + extra.elements.month.value)
        return;
      extraIdentity = identity;
      extraVersion = r?.version ?? null;
      extra.elements.amount.value = r?.amount ?? "";
      dirty(false);
    }
    root.querySelector("#weekly-load").onclick = () => {
      if (canLeave()) loadWeek().catch((e) => status(e.message, true));
    };
    root.querySelector("#extra-load").onclick = () => {
      if (canLeave()) loadExtra().catch((e) => status(e.message, true));
    };
    weekly.onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(weekly)),
        week = data.week;
      delete data.week;
      data.agreedHours =
        data.agreedHours === "" ? null : Number(data.agreedHours);
      if (weekIdentity === selected + ":" + week && weekVersion)
        data.expectedVersion = weekVersion;
      save(employeePath() + "weekly-confirmations/" + week, data, loadWeek);
    };
    extra.onsubmit = (e) => {
      e.preventDefault();
      const value = extra.elements.month.value,
        data = {
          amount:
            extra.elements.amount.value === ""
              ? null
              : Number(extra.elements.amount.value),
        };
      if (extraIdentity === selected + ":" + value && extraVersion)
        data.expectedVersion = extraVersion;
      save(employeePath() + "payroll-extras/" + value, data, loadExtra);
    };
    async function loadEmployees() {
      try {
        let cursor = null,
          employees = [];
        do {
          const r = await api(
            base +
              "employees" +
              (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
          );
          employees.push(...r.data);
          cursor = r.nextCursor;
        } while (cursor && valid());
        if (!valid()) return;
        const select = root.querySelector("#payroll-employee");
        select.innerHTML = employees
          .map((e) => `<option value="${e.id}">${escape(e.name)}</option>`)
          .join("");
        if (!employees.some(e => e.id === selected)) selected = employees[0]?.id ?? "";
        select.value = selected;
        refresh.selectEmployee = (id) => {
          refresh.pendingEmployee = id;
          if (saving || !employees.some(e => e.id === id)) return;
          selected = id;
          select.value = id;
          read++; settingsRead++;
          settings = [];
          root.querySelector("#summary").replaceChildren();
          root.querySelector("#payroll-scorecards").replaceChildren();
          root.querySelector("#settings-list").replaceChildren();
          weekVersion = extraVersion = null;
          weekIdentity = extraIdentity = "";
          retry = null; editing = null;
          form.reset(); weekly.reset(); extra.reset(); dirty(false);
          loadSettings().catch((e) => status(e.message, true));
          refresh();
        };
        select.onchange = () => {
          if (saving || !canLeave()) { select.value = selected; return; }
          refresh.selectEmployee(select.value);
        };
        if (refresh.pendingEmployee) refresh.selectEmployee(refresh.pendingEmployee);
        if (selected) { await loadSettings(); refresh(); }
      } catch (e) {
        if (valid()) status(e.message, true);
      }
    }
    refresh.selectEmployee = (id) => { refresh.pendingEmployee = id; };
    refresh.reloadEmployees = loadEmployees;
    loadEmployees();
  }
  refresh.setPeriod=(value)=>{period=value;refresh();};
  refresh();
  return refresh;
}
