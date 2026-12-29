import { monthRange } from "../../shared/minimum-wage.js";

// A single month navigator shared by all monthly ledger views.
export function monthNavHTML(prefix) {
  return `<div class="month-nav" role="group" aria-label="월별 조회"><button id="${prefix}-prev" class="secondary month-arrow" type="button" aria-label="이전 달">‹</button><button id="${prefix}-month" class="secondary month-center" type="button" title="이번 달로 돌아가기" aria-label="이번 달로 돌아가기"></button><button id="${prefix}-next" class="secondary month-arrow" type="button" aria-label="다음 달">›</button><button id="${prefix}-all" class="secondary month-all" type="button" aria-pressed="false">전체 보기</button></div>`;
}

export function bindMonthNav(root, prefix, {today, initialMonth, initialAll=false, onChange}) {
  const button = name => root.querySelector("#" + prefix + "-" + name);
  let month = initialMonth || today().slice(0,7), all = initialAll;
  function paint() {
    const [year, m] = month.split("-");
    button("month").textContent = all ? "전체 기간" : year + "년 " + Number(m) + "월";
    button("month").dataset.month = month;
    button("all").setAttribute("aria-pressed", String(all));
    button("prev").disabled = !all && month === "1900-01";
    button("next").disabled = !all && month === "9999-12";
  }
  function state() {
    const [from,to] = all ? ["",""] : monthRange(month + "-01");
    return {month,all,from,to};
  }
  function change(nextMonth, nextAll) {
    month=nextMonth; all=nextAll; paint(); onChange(state());
  }
  function step(delta) {
    const [year,m] = month.split("-").map(Number);
    const next = new Date(Date.UTC(year,m-1+delta,1)).toISOString().slice(0,7);
    if (!/^\d{4}-\d{2}$/.test(next) || next < "1900-01" || next > "9999-12") return;
    change(next,false);
  }
  button("prev").onclick = () => step(-1);
  button("next").onclick = () => step(1);
  button("month").onclick = () => change(today().slice(0,7),false);
  button("all").onclick = () => change(month,!all);
  paint();
  return state;
}
