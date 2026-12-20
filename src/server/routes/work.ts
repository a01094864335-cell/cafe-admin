import { sortedRecords } from "../repositories/sorted-records.ts";
import { workRate } from "../repositories/work-rate.ts";
import type { Env } from "../env.ts";
import type { Scope } from "../repositories/scope.ts";
import type { Role } from "../services/memberships.ts";
import { ledgerScope, scopeGuards } from "../repositories/scope.ts";
import { authenticate, csrf } from "../auth/session.ts";
import { body, fields, fail, json, version, string } from "../http.ts";
import { date, text, identifier } from "../validation.ts";
import { command, assertion, changed } from "../services/commands.ts";
import { dto, datePage } from "../repositories/ledger.ts";
export async function employeeRecord(env: Env, s: Scope, id: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM employees WHERE cafe_id=? AND dataset_id=? AND id=? AND deleted_at IS NULL",
  )
    .bind(s.cafeId, s.datasetId, id)
    .first<Record<string, unknown>>();
  if (!row) fail(404, "NOT_FOUND");
  return row;
}
export async function workRoute(
  request: Request,
  env: Env,
  requestId: string,
): Promise<Response | null> {
  const m = new URL(request.url).pathname.match(
    /^\/api\/v1\/cafes\/([A-Za-z0-9_-]+)\/(employees|work-logs|my\/work-logs)(?:\/([A-Za-z0-9_-]+))?$/,
  );
  if (!m) return null;
  const [, cafeId, resource, id] = m,
    employees = resource === "employees",
    mine = resource === "my/work-logs",
    method = request.method,
    writing = method !== "GET",
    deleting = method === "DELETE",
    table = employees ? "employees" : "work_logs";
  if (
    !(
      id
        ? employees
          ? ["GET", "PATCH"]
          : ["GET", "PATCH", "DELETE"]
        : ["GET", "POST"]
    ).includes(method)
  )
    return null;
  const actor = await authenticate(request, env),
    roles: Role[] = mine ? ["owner", "admin", "staff"] : ["owner", "admin"],
    s = await ledgerScope(env, actor, cafeId, writing, roles);
  async function linked() {
    const e = await env.DB.prepare(
      "SELECT id FROM employees WHERE cafe_id=? AND dataset_id=? AND linked_user_id=? AND deleted_at IS NULL",
    )
      .bind(cafeId, s.datasetId, actor.userId)
      .first<{ id: string }>();
    if (!e) fail(403, "EMPLOYEE_NOT_LINKED");
    return e.id;
  }
  const myEmployee = mine ? await linked() : null;
  async function record(deleted = false) {
    const row = await env.DB.prepare(
      `SELECT * FROM ${table} WHERE cafe_id=? AND dataset_id=? AND id=? ${deleted ? "" : "AND deleted_at IS NULL"} ${mine ? "AND employee_id=?" : ""}`,
    )
      .bind(cafeId, s.datasetId, id, ...(mine ? [myEmployee] : []))
      .first<Record<string, unknown>>();
    if (!row) fail(404, "NOT_FOUND");
    return row;
  }
  if (!writing) {
    if (id) return json(dto(await record()), requestId);
    if (employees) {
      return sortedRecords(env, s, request, actor.userId, requestId, "employees");
    }
    const requested = new URL(request.url).searchParams.get("employeeId");
    if (mine && requested) fail(400, "VALIDATION_ERROR");
    const employee = mine
      ? myEmployee
      : requested
        ? identifier(requested)
        : null;
    if (employee) await employeeRecord(env, s, employee);
    const p = datePage(
      request,
      s,
      resource + ":" + (employee ?? ""),
      actor.userId,
    );
    if (!["newest", "oldest"].includes(p.sort)) fail(400, "VALIDATION_ERROR");
    const direction = p.sort === "oldest" ? "ASC" : "DESC";
    const compare = p.sort === "oldest" ? ">" : "<";
    const listQuery = env.DB.prepare(
        `SELECT * FROM work_logs WHERE cafe_id=? AND dataset_id=? AND deleted_at IS NULL ${employee ? "AND employee_id=?" : ""} AND business_date BETWEEN ? AND ? ${p.lastId ? `AND (business_date,id) ${compare} (?,?)` : ""} ORDER BY business_date ${direction},id ${direction} LIMIT ?`,
      )
        .bind(
          cafeId,
          s.datasetId,
          ...(employee ? [employee] : []),
          p.from,
          p.to,
          ...(p.lastId ? [p.lastDate, p.lastId] : []),
          p.limit + 1,
        )
;

    const start = "(cast(substr(start_time,1,2) AS INTEGER)*60+cast(substr(start_time,4,2) AS INTEGER))";
    const end = "(cast(substr(end_time,1,2) AS INTEGER)*60+cast(substr(end_time,4,2) AS INTEGER))";
    const minutes = `(${end}-${start}+CASE WHEN ${end}<${start} THEN 1440 ELSE 0 END-break_minutes)`;
    const complete = `start_time IS NOT NULL AND start_time<>'' AND end_time IS NOT NULL AND end_time<>'' AND break_missing=0 AND ${minutes}>0 AND (${end}-${start}+CASE WHEN ${end}<${start} THEN 1440 ELSE 0 END)<1440 AND (${end}>=${start} OR substr(date(business_date,'+1 day'),1,7)=substr(business_date,1,7))`;
    const totalsQuery = env.DB.prepare(`SELECT count(*) count,count(DISTINCT business_date) days,coalesce(sum(CASE WHEN ${complete} THEN ${minutes} ELSE 0 END),0) minutes,coalesce(sum(CASE WHEN ${complete} THEN 0 ELSE 1 END),0) incomplete FROM work_logs WHERE cafe_id=? AND dataset_id=? AND deleted_at IS NULL ${employee ? "AND employee_id=?" : ""} AND business_date BETWEEN ? AND ?`).bind(cafeId,s.datasetId,...(employee ? [employee] : []),p.from,p.to);
    const result = await env.DB.batch<Record<string, any>>([listQuery, totalsQuery]);
    const rows = result[0].results, summary = result[1].results[0];
    const data = rows.slice(0, p.limit),
      last = data.at(-1);
    return Response.json(
      {
        summary,
        data: data.map(dto),
        nextCursor:
          rows.length > p.limit
            ? btoa(
                JSON.stringify({
                  binding: p.binding,
                  date: last!.business_date,
                  id: last!.id,
                }),
              )
            : null,
        requestId,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  await csrf(request, env, actor);
  const input = await body(request);
  fields(
    input,
    deleting
      ? ["expectedVersion"]
      : employees
        ? [
            "name",
            "linkedUserId",
            "hireDate",
            "endDate",
            ...(id ? ["expectedVersion"] : []),
          ]
        : [
            "businessDate",
            "startTime",
            "endTime",
            "breakMinutes",
            "note",
            "rateMode",
            ...(mine ? [] : ["hourlyRate"]),
            ...(mine ? [] : ["employeeId"]),
            ...(id ? ["expectedVersion"] : []),
          ],
  );
  const expected = id ? version(input.expectedVersion) : null,
    values: Record<string, string | number | null> = {};
  if (!employees && !deleting && "rateMode" in input &&
      !(mine ? ["settings"] : ["settings", "minimum", "custom"]).includes(String(input.rateMode))) fail(400, "VALIDATION_ERROR");
  const assign = (
    key: string,
    column: string,
    validate: (v: unknown) => string | number | null,
    fallback?: unknown,
  ) => {
    if (key in input) values[column] = validate(input[key]);
    else if (!id) values[column] = validate(fallback);
  };
  if (!deleting) {
    if (employees) {
      assign("name", "name", (v) => string(v, 200));
      assign(
        "linkedUserId",
        "linked_user_id",
        (v) => (v === null ? null : identifier(v)),
        null,
      );
      for (const key of ["hire", "end"])
        assign(
          key + "Date",
          key + "_date",
          (v) => (v === null ? null : date(v)),
          null,
        );
    } else {
      if (!mine) assign("employeeId", "employee_id", identifier);
      else if (!id) values.employee_id = myEmployee;
      assign("businessDate", "business_date", date);
      for (const key of ["start", "end"])
        assign(
          key + "Time",
          key + "_time",
          (v) => {
            if (
              typeof v !== "string" ||
              (v !== "" &&
                !(key === "end" && v === "24:00") &&
                !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
            )
              fail(400, "VALIDATION_ERROR");
            return v;
          },
          "",
        );
      if (!id || "breakMinutes" in input)
        values.break_missing = input.breakMinutes === null ? 1 : 0;
      assign(
        "breakMinutes",
        "break_minutes",
        (v) => {
          if (v === null) return 0;
          if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 1440)
            fail(400, "VALIDATION_ERROR");
          return v as number;
        },
        0,
      );
      assign("note", "note", text, "");
    }
    if (!Object.keys(values).length) fail(400, "VALIDATION_ERROR");
  }
  const authorize = async () => {
    const current = await ledgerScope(env, actor, cafeId, true, roles);
    if (current.datasetId !== s.datasetId) fail(409, "VERSION_CONFLICT");
    if (mine && (await linked()) !== myEmployee)
      fail(403, "EMPLOYEE_NOT_LINKED");
    if (id) await record(deleting);
  };
  const result = (await command(
    env,
    actor,
    request,
    { values, expected, ...(input.rateMode ? { rateMode: input.rateMode, hourlyRate: input.hourlyRate ?? null } : {}) },
    authorize,
    async () => {
      const target = id ?? crypto.randomUUID(),
        ids: string[] = [],
        statements = scopeGuards(env, actor, s, ids, roles),
        now = new Date().toISOString();
      const old = id ? await record(deleting) : {},
        next = { ...old, ...values };
      if (employees) {
        if (
          next.hire_date &&
          next.end_date &&
          String(next.hire_date) > String(next.end_date)
        )
          fail(400, "VALIDATION_ERROR");
        if (next.linked_user_id)
          statements.push(
            assertion(
              env,
              ids,
              "EXISTS(SELECT 1 FROM memberships WHERE cafe_id=? AND user_id=? AND status='active')",
              cafeId,
              String(next.linked_user_id),
            ),
          );
      } else {
        await employeeRecord(env, s, String(next.employee_id));
        if (!deleting && (input.rateMode || old.hourly_rate)) {
          // Editing time/date keeps a saved explicit rate unless the operator chooses a new mode.
          const mode = input.rateMode ? String(input.rateMode) : "custom";
          Object.assign(values, await workRate(env, s, next, mode, input.rateMode ? input.hourlyRate : old.hourly_rate));
        }
        statements.push(
          assertion(
            env,
            ids,
            `EXISTS(SELECT 1 FROM employees WHERE cafe_id=? AND dataset_id=? AND id=? AND deleted_at IS NULL ${mine ? "AND linked_user_id=?" : ""})`,
            cafeId,
            s.datasetId,
            String(next.employee_id),
            ...(mine ? [actor.userId] : []),
          ),
        );
      }
      const columns = Object.keys(values);
      if (!id)
        statements.push(
          env.DB.prepare(
            `INSERT INTO ${table}(cafe_id,dataset_id,id,created_by,updated_by,${columns.join(",")}) VALUES (${Array(
              columns.length + 5,
            )
              .fill("?")
              .join(",")})`,
          ).bind(
            cafeId,
            s.datasetId,
            target,
            actor.userId,
            actor.userId,
            ...Object.values(values),
          ),
        );
      else
        statements.push(
          env.DB.prepare(
            `UPDATE ${table} SET ${deleting ? "deleted_at=?" : columns.map((c) => c + "=?").join(",")},version=version+1,updated_at=?,updated_by=? WHERE cafe_id=? AND dataset_id=? AND id=? AND version=? AND deleted_at IS NULL`,
          ).bind(
            ...(deleting ? [now] : Object.values(values)),
            now,
            actor.userId,
            cafeId,
            s.datasetId,
            target,
            expected,
          ),
          changed(env, ids),
        );
      return {
        cafeId,
        statements,
        assertionIds: ids,
        target,
        action:
          resource + "." + (deleting ? "delete" : id ? "update" : "create"),
        result: {
          id: target,
          datasetId: s.datasetId,
          version: (expected ?? 0) + 1,
        },
      };
    },
  )) as { id: string; datasetId: string; version: number };
  if (result.datasetId !== s.datasetId) fail(404, "NOT_FOUND");
  if (deleting)
    return json(
      { id: result.id, deleted: true, version: result.version },
      requestId,
    );
  const row = await env.DB.prepare(
    `SELECT * FROM ${table} WHERE cafe_id=? AND dataset_id=? AND id=? AND deleted_at IS NULL ${mine ? "AND employee_id=?" : ""}`,
  )
    .bind(cafeId, s.datasetId, result.id, ...(mine ? [myEmployee] : []))
    .first<Record<string, unknown>>();
  if (!row) fail(404, "NOT_FOUND");
  return json(dto(row), requestId, id ? 200 : 201);
}
