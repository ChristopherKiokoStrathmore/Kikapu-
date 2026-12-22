// A busy hour on the day, against a seeded API (never production):
//   python manage.py seed_demo --households 300 --guests 600 --live
//   k6 run -e KIKAPU_API=http://localhost:8000/api/v1 load/k6-day.js
// Ten phones poll /sync every 5 seconds; six desks register a household every 20 seconds; two lorries hand
// over from their copy as fast as a person could. Thresholds follow the plan: p95 sync under 500 ms.
import http from "k6/http";
import { check, sleep } from "k6";

const API = __ENV.KIKAPU_API || "http://localhost:8000/api/v1";
const PIN = __ENV.KIKAPU_PIN || "1234"; // seed_demo's demo PIN
const PHONES = [
  ["Desk 1", "0700000101"],
  ["Desk 2", "0700000102"],
  ["Desk 3", "0700000103"],
  ["Desk 4", "0700000104"],
  ["Desk 5", "0700000105"],
  ["Desk 6", "0700000106"],
  ["Lorry 1", "0700000201"],
  ["Lorry 2", "0700000202"],
  ["Gate 1", "0700000301"],
  ["Admin 1", "0700000401"],
];

export const options = {
  scenarios: {
    day: {
      executor: "constant-vus",
      vus: PHONES.length,
      duration: __ENV.DURATION || "5m",
    },
  },
  thresholds: {
    "http_req_duration{name:sync}": ["p(95)<500"],
    "http_req_duration{name:actions}": ["p(95)<800"],
    http_req_failed: ["rate<0.01"],
  },
};

function uuid7() {
  const hex = (n) =>
    Array.from({ length: n }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join("");
  const ms = Date.now().toString(16).padStart(12, "0");
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

// One fixed install id per label, so the same label can be signed in again on the next run.
const installId = (index) =>
  `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

export function setup() {
  return PHONES.map(([label, code], index) => {
    const res = http.post(
      `${API}/auth/pin`,
      JSON.stringify({
        staff_code: code,
        pin: PIN,
        device_id: installId(index),
        device_label: label,
      }),
      {
        headers: { "Content-Type": "application/json" },
        tags: { name: "login" },
      },
    );
    check(res, { "signed in": (r) => r.status === 200 });
    const body = res.json();
    return {
      token: body.token,
      device: body.device.id,
      staffId: body.staff.id,
      role: body.staff.role,
    };
  });
}

let cursor = 0;
const houses = [];

export default function (phones) {
  const me = phones[__VU - 1];
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${me.token}`,
    "X-Device-Id": me.device,
    "X-App-Version": "1.0.0",
    "X-Outbox-Pending": "0",
  };
  let more = true;
  while (more) {
    const res = http.get(`${API}/sync?since=${cursor}&limit=500`, {
      headers,
      tags: { name: "sync" },
    });
    if (!check(res, { "sync 200": (r) => r.status === 200 })) break;
    const page = res.json();
    for (const change of page.changes) {
      if (
        change.entity === "household" &&
        change.data &&
        change.data.status === "green"
      )
        houses.push(change.entity_id);
    }
    cursor = page.cursor;
    more = page.more;
  }

  const at = new Date().toISOString();
  if (me.role === "desk" && Math.random() < 0.25) {
    const action = {
      id: uuid7(),
      seq: 1,
      type: "household.create",
      at,
      staff_id: me.staffId,
      payload: {
        id: uuid7(),
        key_type: "phone",
        key: `0798${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`,
        people: [
          { id: uuid7(), full_name: "Load Test Household", kind: "adult" },
        ],
      },
    };
    const res = http.post(
      `${API}/actions`,
      JSON.stringify({ actions: [action] }),
      { headers, tags: { name: "actions" } },
    );
    check(res, { "actions 200": (r) => r.status === 200 });
  }
  if (me.role === "lorry" && houses.length) {
    const house = houses.splice(
      Math.floor(Math.random() * houses.length),
      1,
    )[0];
    const action = {
      id: uuid7(),
      seq: 1,
      type: "handout.create",
      at,
      staff_id: me.staffId,
      payload: { household_id: house, copy_age_seconds: 5 },
    };
    const res = http.post(
      `${API}/actions`,
      JSON.stringify({ actions: [action] }),
      { headers, tags: { name: "actions" } },
    );
    check(res, { "actions 200": (r) => r.status === 200 });
  }
  sleep(5);
}
