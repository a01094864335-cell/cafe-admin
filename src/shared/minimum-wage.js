// Korea Minimum Wage Commission, verified 2026-12-17.
// https://minimumwage.go.kr/minWage/policy/decisionMain.do
// Calendar-year rates only; earlier partial-year periods are not inferred.
export const minimumWages = Object.freeze({
  2007: 3480, 2008: 3770, 2009: 4000, 2010: 4110, 2011: 4320,
  2012: 4580, 2013: 4860, 2014: 5210, 2015: 5580, 2016: 6030,
  2017: 6470, 2018: 7530, 2019: 8350, 2020: 8590, 2021: 8720,
  2022: 9160, 2023: 9620, 2024: 9860, 2025: 10030, 2026: 10320, 2027: 10700,
});
export const minimumWage = (date) => minimumWages[String(date).slice(0, 4)] ?? null;
export function seoulDate(now = new Date()) {
  return now.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}
export function monthRange(date = seoulDate()) {
  const month = date.slice(0, 7);
  const [year, m] = month.split("-").map(Number);
  return [month + "-01", month + "-" + new Date(Date.UTC(year, m, 0)).getUTCDate()];
}
