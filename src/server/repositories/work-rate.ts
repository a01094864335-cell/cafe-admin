import { createCalculations } from "../../shared/calculations/ledger.js";
import { minimumWage } from "../../shared/minimum-wage.js";
import { fail } from "../http.ts";
import type { Env } from "../env.ts";
import type { Scope } from "./scope.ts";

export async function workRate(env: Env, scope: Scope, row: Record<string, any>, mode: string, rate?: unknown) {
  let amount: number | null;
  if (mode === "custom") {
    if (!Number.isSafeInteger(rate) || Number(rate) < 1 || Number(rate) > 1e12) fail(400, "VALIDATION_ERROR");
    amount = Number(rate);
  } else if (mode === "minimum") amount = minimumWage(row.business_date);
  else if (mode === "settings") {
    const configured = await env.DB.prepare("SELECT r.hourly_rate FROM payroll_settings s JOIN payroll_rates r ON r.cafe_id=s.cafe_id AND r.dataset_id=s.dataset_id AND r.settings_id=s.id WHERE s.cafe_id=? AND s.dataset_id=? AND s.employee_id=? AND s.deleted_at IS NULL AND s.effective_from<=? AND (s.effective_to IS NULL OR s.effective_to>=?) AND r.year=?")
      .bind(scope.cafeId, scope.datasetId, row.employee_id, row.business_date, row.business_date, Number(String(row.business_date).slice(0,4))).first<{hourly_rate:number|null}>();
    amount = configured?.hourly_rate ?? minimumWage(row.business_date);
    if (configured?.hourly_rate == null) mode = "minimum";
  } else fail(400, "VALIDATION_ERROR");
  if (!amount) fail(400, "HOURLY_RATE_REQUIRED");
  const computed = createCalculations({employment: { rates: {[String(row.business_date).slice(0,4)]: amount}}}, row.business_date, row.business_date).shift({date:row.business_date,start:row.start_time,end:row.end_time,breakMinutes:row.break_missing ? null : row.break_minutes});
  if (computed.base !== null && !Number.isSafeInteger(computed.base)) fail(400,"SUMMARY_OUT_OF_RANGE");
  return { hourly_rate: amount, base_amount: computed.base, rate_mode: mode };
}
