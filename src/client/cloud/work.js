import { exportButton, bindExport, collectRows, rangeName, tab as sheetTab } from "./screen-export.js";
import { minimumWage, minimumWages, seoulDate, monthRange } from "../../shared/minimum-wage.js";
import { scorecards } from "./scorecards.js";
export function workScreen({
  root,
  cafe,
  staff,
  api,
  escape,
  status,
  valid,
  dirty,
  canLeave,
  onChange = () => {},
  onSelect = () => {},
}) {
  let employees = [],
    selected = "",
    rows = [],
    cursor = null,
    editing = null,
    retry = null,
    saving = false,
    read = 0,
    registering = false,
    createdEmployee = null;
  const date = () => seoulDate();
  let allMonths = false, rateSettings = [], rateRead = 0;
  const base = `/api/v1/cafes/${cafe.id}/`,
    resource = staff ? "my/work-logs" : "work-logs";
  root.innerHTML = `${staff ? "" : '<div id="employee-tabs" class="employee-tabs" role="tablist" aria-label="직원별 근무·급여"></div>'}${staff ? "" : `<section class="card"><div class="section-head"><h2>직원 관리</h2><button type="button" id="employee-new" class="secondary">신규 직원 추가</button></div><form id="employee-form"><label>이름<input name="name" maxlength="200" required></label><label>연결 계정<select name="linkedUserId"><option value="">계정 없이 관리</option></select></label><label>입사일<input name="hireDate" type="date"></label><label>퇴사일<input name="endDate" type="date"></label><fieldset id="employee-payroll" hidden disabled class="wide"><legend>시급 · 예상 근무 주기</legend><label>시급 기준<select name="rateMode"><option value="minimum">연도별 최저시급 자동</option><option value="custom">맞춤 시급</option></select></label><label>시급(원)<input name="hourlyRate" type="number" min="1" step="1" required></label><label>주 약정 근무시간<input name="weeklyHours" type="number" min="0" max="40" step="0.01" required></label><label>근무 주기 시작일<input name="firstWeek" type="date" required></label><label>주휴일<select name="holidayDay" required><option value="">선택하세요</option>${["일", "월", "화", "수", "목", "금", "토"].map(d => `<option>${d}</option>`).join("")}</select></label><label>통상 근로자 주 근무일수<input name="normalDays" type="number" min="0.01" max="7" step="0.01" value="5" required></label><p>시작일부터 매주 반복되는 약정 시간을 설정합니다. 주휴수당은 주별 개근·재직 확인 후 비용에 합산됩니다.</p></fieldset><button id="employee-create" hidden>직원 등록</button><button type="button" id="employee-edit" class="secondary">선택 직원 수정</button></form></section>`}<section class="card"><h2>근무 기록</h2><p id="selected-employee"></p><form id="work-form"><label>근무일<input name="businessDate" type="date" required></label><label>출근 (24시간제)<input name="startTime" type="text" inputmode="numeric" maxlength="5" placeholder="09:00" pattern="(?:[01][0-9]|2[0-3]):?[0-5][0-9]" title="00:00~23:59 또는 숫자 4자리"></label><label>퇴근 (24시간제)<input name="endTime" type="text" inputmode="numeric" maxlength="5" placeholder="18:00" pattern="(?:(?:[01][0-9]|2[0-3]):?[0-5][0-9]|24:?00)" title="00:00~24:00 또는 숫자 4자리"></label><p class="wide">시간은 숫자 4자리로 입력해도 됩니다. 예: 0900 → 09:00, 1830 → 18:30. 퇴근은 24:00도 가능합니다.</p><label>휴게(분)<input name="breakMinutes" type="number" min="0" max="1440" step="1" value="0" required></label>${staff ? "" : '<label>시급 기준<select name="rateMode"><option value="settings">직원 설정 · 없으면 최저시급</option><option value="minimum">근무 연도 최저시급</option><option value="custom">직접 입력</option><option value="legacy" hidden>기존 급여 설정 유지</option></select></label><label>적용 시급(원)<input name="hourlyRate" type="number" min="1" max="1000000000000" step="1" required readonly></label><p id="work-rate-hint" class="wide"></p>'}<label class="wide">메모<input name="note" maxlength="2000"></label><div class="form-actions"><button>저장</button><button id="work-reset" type="button" class="secondary">입력 지우기</button></div></form></section><section class="card"><h2>근무 내역</h2><div class="filters"><label>조회 월<input id="work-month" type="month" value="${date().slice(0,7)}"></label><button id="work-all" class="secondary" type="button" aria-pressed="false">전체 보기</button><button id="work-this-month" class="secondary" type="button">이번 달</button><p id="work-period" aria-live="polite"></p><label>정렬<select id="work-sort"><option value="newest">최근일</option><option value="oldest">최초일</option></select></label><button id="work-filter" class="secondary">조회</button></div><div id="work-scorecards" aria-live="polite"></div><div id="work-records"></div><button id="work-more" hidden class="secondary">더 보기</button></section>`;
  const form = root.querySelector("#work-form"),
    records = root.querySelector("#work-records");
  form.elements.businessDate.value = date();
  // A numeric mobile keyboard may not have a colon. Accept HHMM as well
  // as HH:MM, then always send the existing canonical API format.
  const normalizeTime = (value) => /^\d{4}$/.test(value)
    ? value.slice(0, 2) + ":" + value.slice(2)
    : value;
  for (const key of ["startTime", "endTime"]) {
    const input = form.elements[key];
    input.addEventListener("blur", () => { input.value = normalizeTime(input.value); });
  }
  form.oninput = () => dirty(true);
  function updateRate() {
    if (staff) return;
    const mode = form.elements.rateMode.value, day = form.elements.businessDate.value;
    const field = form.elements.hourlyRate;
    field.readOnly = mode !== "custom";
    field.required = mode !== "legacy";
    if (mode !== "custom") {
      const setting = rateSettings.find(s => s.effectiveFrom <= day && (!s.effectiveTo || s.effectiveTo >= day));
      field.value = mode === "legacy" ? "" : (mode === "settings" ? setting?.rates?.[day.slice(0,4)] ?? minimumWage(day) : minimumWage(day)) ?? "";
    }
    root.querySelector("#work-rate-hint").textContent = mode === "legacy" ? "과거 기록의 기존 급여 기준을 유지합니다." : field.value ? "저장할 때 적용 시급과 기본급을 함께 보관합니다." : "이 연도는 고시된 기본 시급이 없습니다. 확인한 시급을 직접 입력해 주세요.";
  }
  if (!staff) {
    form.elements.businessDate.onchange = updateRate;
    form.elements.rateMode.onchange = () => { updateRate(); dirty(true); };
  }
  async function loadRates() {
    if (staff || !selected) return;
    const ticket = ++rateRead, employee = selected;
    form.querySelector('button[type="submit"], button:not([type])').disabled = true;
    try {
      const rates = await all(base + "employees/" + employee + "/payroll-settings");
      if (!valid() || ticket !== rateRead || employee !== selected) return;
      rateSettings = rates;
      updateRate();
      form.querySelector('button[type="submit"], button:not([type])').disabled = false;
    } catch (e) { if (valid() && ticket === rateRead) status(e.message, true); }
  }

  function reset() {
    form.reset();
    form.elements.businessDate.value = date();
    editing = null;
    retry = null;
    updateRate();
    dirty(false);
  }
  root.querySelector("#work-reset").onclick = () => {
    if (canLeave()) reset();
  };
  async function all(path) {
    let cursor = null,
      result = [];
    do {
      const r = await api(
        path +
          (path.includes("?") ? "&" : "?") +
          "limit=100" +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      );
      result.push(...r.data);
      cursor = r.nextCursor;
    } while (cursor && valid());
    return result;
  }
  async function write(path, method, data) {
    const signature = JSON.stringify([path, method, data]);
    if (retry?.signature !== signature)
      retry = { signature, key: crypto.randomUUID() };
    return api(path, { method, data, key: retry.key });
  }
  async function loadEmployees() {
    employees = await all(base + "employees");
    if (!valid()) return;
    if (!employees.some((e) => e.id === selected)) selected = employees[0]?.id ?? "";
    const tabs = root.querySelector("#employee-tabs");
    tabs.innerHTML = employees.map(e => `<button type="button" role="tab" aria-selected="${e.id === selected}" data-employee="${escape(e.id)}">${escape(e.name)}</button>`).join("") || '<p class="empty">등록된 직원이 없습니다. 신규 직원을 추가해 주세요.</p>';
    function showSelection() {
      for (const button of tabs.querySelectorAll('[role="tab"]')) button.setAttribute("aria-selected", String(button.dataset.employee === selected));
      root.querySelector("#selected-employee").textContent = employees.find(e => e.id === selected)?.name ?? "직원을 먼저 추가해 주세요.";
      for (const el of form.elements) el.disabled = !selected;
    }
    tabs.querySelectorAll("[data-employee]").forEach(button => button.onclick = () => {
      if (saving || button.dataset.employee === selected || !canLeave()) return;
      selected = button.dataset.employee;
      registering = false;
      root.querySelector("#employee-payroll").hidden = true;
      root.querySelector("#employee-payroll").disabled = true;
      root.querySelector("#employee-create").hidden = true;
      root.querySelector("#employee-edit").hidden = false;
      root.querySelector("#employee-form").elements.hireDate.required = false;
      read++; rows = []; cursor = null; rateSettings = []; records.replaceChildren();
      root.querySelector("#work-scorecards").replaceChildren();
      reset(); showSelection(); fillEmployee(); loadRates(); refresh(); onSelect(selected);
    });
    showSelection();
    read++; rows = []; cursor = null; records.replaceChildren();
    root.querySelector("#work-scorecards").replaceChildren();
    root.querySelector("#work-more").hidden = true;
    loadRates();
    onSelect(selected);
    if (!registering) fillEmployee();
  }
  function fillEmployee() {
    if (staff) return;
    const ef = root.querySelector("#employee-form"),
      e = employees.find((e) => e.id === selected);
    if (e)
      for (const k of ["name", "linkedUserId", "hireDate", "endDate"])
        ef.elements[k].value = e[k] ?? "";
  }
  function workCriteria() {
    const q=new URLSearchParams({sort:root.querySelector("#work-sort").value});
    if (!staff) q.set("employeeId",selected);
    if (!allMonths) {
      const month=root.querySelector("#work-month").value;
      if (!/^\d{4}-\d{2}$/.test(month)) return null;
      const [from,to]=monthRange(month+"-01");
      q.set("from",from);q.set("to",to);
    }
    return q;
  }
  root.querySelector("#work-filter").insertAdjacentHTML("afterend",exportButton("work-xlsx"));
  const exportWork=root.querySelector("#work-xlsx");
  exportWork.disabled=true;
  let appliedWork=null;
  bindExport(exportWork,{valid,status,prepare:async()=>{
    const q=workCriteria(), criteria=q?.toString();
    if (!criteria || appliedWork!==criteria || (!staff && !selected)) throw Error("직원과 조회 기간을 먼저 확인해 주세요.");
    const employee=employees.find(e=>e.id===selected)?.name ?? "내 근무";
    const inScope=()=>valid() && appliedWork===criteria && workCriteria()?.toString()===criteria;
    const rows=await collectRows(api,base+resource,q,inScope);
    if (!inScope()) return;
    return {name:"근무 내역_"+employee+"_"+rangeName(q.get("from"),q.get("to")),sheets:[
      sheetTab("근무 내역",["직원","날짜","시작","종료","휴게(분)",...(staff?[]:["적용 시급","기본급"]),"메모"],rows,
        r=>[employee,r.businessDate,r.startTime,r.endTime,r.breakMinutes,...(staff?[]:[r.hourlyRate,r.baseAmount]),r.note]),
    ]};
  }});
  async function refresh(append = false) {
    if (saving || !valid() || (!staff && !selected)) return;
    const ticket=++read,q=workCriteria();
    if (!q) return;
    const criteria=q.toString();
    if (append && appliedWork!==criteria) append=false;
    q.set("limit","50");
    if (!append) {
      appliedWork=null; exportWork.disabled=true; exportWork.clearExport();
      rows = []; cursor = null; records.replaceChildren();
      root.querySelector("#work-scorecards").replaceChildren();
      root.querySelector("#work-more").hidden = true;
    }

    root.querySelector("#work-period").textContent = allMonths ? "선택 직원의 모든 월 기록" : root.querySelector("#work-month").value + " 근무 기록";
    if (append && cursor) q.set("cursor", cursor);
    try {
      const r = await api(base + resource + "?" + q);
      if (!valid() || ticket !== read) return;
      rows = append ? [...rows, ...r.data] : r.data;
      cursor = r.nextCursor;
      appliedWork=criteria;exportWork.disabled=false;
      if (r.summary) scorecards(root.querySelector("#work-scorecards"),[
        {label:"근무 기록",value:r.summary.count,unit:"건"},
        {label:"근무한 날짜",value:r.summary.days,unit:"일"},
        {label:"총 실근로",value:`${Math.floor(r.summary.minutes/60)}시간 ${r.summary.minutes%60}분`},
        {label:"확인 필요",value:r.summary.incomplete,unit:"건",hint:"출퇴근·휴게 미입력 또는 시간 오류"},
      ]);
      draw();
      status("최신 근무 기록입니다.");
    } catch (e) {
      if (valid() && ticket === read) {
        root.querySelector("#work-scorecards")?.replaceChildren();
        if (
          [
            "FORBIDDEN",
            "NOT_FOUND",
            "UNAUTHENTICATED",
            "EMPLOYEE_NOT_LINKED",
          ].includes(e.code)
        )
          { records.replaceChildren(); root.querySelector("#work-scorecards").replaceChildren(); }
        status(e.message, true);
      }
    }
  }
  function draw() {
    records.innerHTML = rows.length
      ? `<div class="table-scroll"><table><thead><tr><th>날짜</th><th>시작</th><th>종료</th><th>휴게</th><th>적용 시급</th><th>기본급</th><th>메모</th><th>관리</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.businessDate}</td><td>${r.startTime || "미입력"}</td><td>${r.endTime || "미입력"}</td><td>${r.breakMinutes}분</td><td>${r.hourlyRate == null ? "기존 급여 기준" : r.hourlyRate.toLocaleString("ko-KR") + "원"}</td><td>${r.baseAmount == null ? "미확정" : r.baseAmount.toLocaleString("ko-KR") + "원"}</td><td>${escape(r.note)}</td><td><button class="text-button" data-edit="${r.id}">수정</button><button class="text-button danger" data-delete="${r.id}">삭제</button></td></tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">${allMonths ? '등록된 근무가 없습니다.' : '선택한 달의 근무 기록이 없습니다. 전체 보기로 다른 달의 기록을 확인할 수 있습니다.'}</p>`;
    root.querySelector("#work-more").hidden = !cursor;
    records.querySelectorAll("[data-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          if (saving || !canLeave()) return;
          editing = rows.find((r) => r.id === b.dataset.edit);
          for (const k of [
            "businessDate",
            "startTime",
            "endTime",
            "breakMinutes",
            "note",
          ])
            form.elements[k].value = editing[k] ?? "";
          if (!staff) {
            form.elements.rateMode.value = editing.hourlyRate == null ? "legacy" : "custom";
            form.elements.hourlyRate.value = editing.hourlyRate ?? "";
            updateRate();
          }
          dirty(true);
        }),
    );
    records.querySelectorAll("[data-delete]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (saving || !confirm("이 근무 기록을 삭제할까요?")) return;
          const r = rows.find((r) => r.id === b.dataset.delete);
          saving = true;
          let success = false;
          try {
            await write(base + resource + "/" + r.id, "DELETE", {
              expectedVersion: r.version,
            });
            retry = null;
            success = true;
          } catch (e) {
            if (valid()) status(e.message, true);
          } finally {
            saving = false;
            if (success && valid()) { refresh(); onChange(); }
          }
        }),
    );
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saving || (!staff && !selected)) return;
    const data = Object.fromEntries(new FormData(form));
    for (const key of ["startTime", "endTime"]) data[key] = normalizeTime(data[key]);
    data.breakMinutes = Number(data.breakMinutes);
    if (staff) { if (!editing) data.rateMode = "settings"; }
    else if (data.rateMode === "legacy") { delete data.rateMode; delete data.hourlyRate; }
    else if (data.rateMode === "custom") data.hourlyRate = Number(data.hourlyRate);
    else delete data.hourlyRate;
    if (!staff) data.employeeId = selected;
    if (editing) data.expectedVersion = editing.version;
    saving = true;
    for (const el of form.elements) el.disabled = true;
    let success = false;
    try {
      await write(
        base + resource + (editing ? "/" + editing.id : ""),
        editing ? "PATCH" : "POST",
        data,
      );
      if (valid()) reset();
      success = true;
    } catch (e) {
      if (valid()) status(e.message, true);
    } finally {
      saving = false;
      for (const el of form.elements) el.disabled = false;
      if (success && valid()) { refresh(); onChange(); }
    }
  };
  if (!staff) {
    const ef = root.querySelector("#employee-form");
    for (const field of ef.elements) field.disabled = true;
    ef.oninput = () => dirty(true);
    const employeeRate = () => {
      const automatic = ef.elements.rateMode.value === "minimum";
      ef.elements.hourlyRate.readOnly = automatic;
      if (automatic) ef.elements.hourlyRate.value = minimumWage(ef.elements.hireDate.value) ?? "";
    };
    ef.elements.hireDate.onchange = employeeRate;
    ef.elements.rateMode.onchange = employeeRate;
    const payrollFields = root.querySelector("#employee-payroll");
    root.querySelector("#employee-new").onclick = () => {
      if (saving || !canLeave()) return;
      registering = true;
      createdEmployee = null;
      ef.reset();
      ef.elements.hireDate.required = true;
      ef.elements.hireDate.value = date();
      ef.elements.firstWeek.value = date();
      employeeRate();
      payrollFields.hidden = payrollFields.disabled = false;
      root.querySelector("#employee-create").hidden = false;
      root.querySelector("#employee-edit").hidden = true;
      ef.elements.name.focus();
      dirty(true);
    };
    const saveEmployee = async (update) => {
      if (saving) return;
      if (!ef.reportValidity()) return;
      const values = Object.fromEntries(new FormData(ef));
      if (!update && !values.hourlyRate) {
        status("해당 연도의 기본 시급이 없습니다. 맞춤 시급을 직접 입력해 주세요.", true);
        return;
      }
      const data = Object.fromEntries(["name", "linkedUserId", "hireDate", "endDate"].map(k => [k, values[k]]));
      for (const k of ["linkedUserId", "hireDate", "endDate"]) data[k] ||= null;
      const e = employees.find((e) => e.id === selected);
      if (update && !e) return;
      if (update) data.expectedVersion = e.version;
      saving = true;
      try {
        const r = !update && createdEmployee ? createdEmployee : await write(
          base + "employees" + (update ? "/" + e.id : ""),
          update ? "PATCH" : "POST",
          data,
        );
        selected = r.data.id;
        if (!update) {
          createdEmployee = r;
          await write(base + "employees/" + selected + "/payroll-settings", "PATCH", {
            effectiveFrom: data.hireDate,
            effectiveTo: data.endDate,
            firstWeek: values.firstWeek,
            weeklyHours: Number(values.weeklyHours),
            holidayDay: values.holidayDay,
            normalDays: Number(values.normalDays),
            calculationStart: data.hireDate,
            calculationEnd: data.endDate || `${Number(data.hireDate.slice(0, 4)) + 1}-12-31`,
            rates: values.rateMode === "minimum" ? Object.fromEntries(Object.entries(minimumWages).filter(([year]) => Number(year) >= Number(data.hireDate.slice(0,4)))) : { [data.hireDate.slice(0, 4)]: Number(values.hourlyRate) },
          });
          createdEmployee = null;
          registering = false;
          payrollFields.hidden = payrollFields.disabled = true;
          ef.elements.hireDate.required = false;
          root.querySelector("#employee-create").hidden = true;
          root.querySelector("#employee-edit").hidden = false;
        }
        dirty(false);
        retry = null;
        if (valid()) {
          await loadEmployees();
          reset();
          onChange();
          status("직원 정보를 저장했습니다.");
        }
      } catch (e) {
        if (valid()) status(e.message, true);
      } finally {
        saving = false;
        if (valid()) refresh();
      }
    };
    ef.onsubmit = (e) => {
      e.preventDefault();
      saveEmployee(false);
    };
    root.querySelector("#employee-edit").onclick = () => saveEmployee(true);
    (async () => {
      try {
        const members = await all(base + "members");
        if (!valid()) return;
        ef.elements.linkedUserId.innerHTML =
          '<option value="">계정 없이 관리</option>' +
          members
            .filter((m) => m.status === "active")
            .map(
              (m) =>
                `<option value="${escape(m.userId)}">${escape(m.name)} · ${escape(m.email)}</option>`,
            )
            .join("");
        await loadEmployees();
        for (const field of ef.elements) field.disabled = false;
        payrollFields.disabled = !registering;
        refresh();
      } catch (e) {
        if (valid()) status(e.message, true);
      }
    })();
  } else refresh();
  function period(allMonthsValue) {
    allMonths = allMonthsValue;
    root.querySelector("#work-all").setAttribute("aria-pressed", String(allMonths));
    root.querySelector("#work-month").disabled = allMonths;
    cursor = null; refresh();
  }
  root.querySelector("#work-all").onclick = () => period(!allMonths);
  root.querySelector("#work-this-month").onclick = () => { root.querySelector("#work-month").value = date().slice(0,7); period(false); };
  root.querySelector("#work-month").onchange = () => period(false);
  root.querySelector("#work-sort").onchange = () => refresh();
  root.querySelector("#work-filter").onclick = () => refresh();
  root.querySelector("#work-more").onclick = () => refresh(true);
  return refresh;
}
