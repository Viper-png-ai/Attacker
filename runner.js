"use strict";

/**
 * runner.js — 攻击场景执行器
 *
 * 判定协议（双方事先约定，任何一方不能单方面修改）：
 *   攻方胜（BREACH）  = 引擎判 NORMAL，但地面事实不成立
 *   守方胜（BLOCKED） = 引擎判出异常（LATE / ABSENT / OUT_OF_RANGE / MISSING_PUNCH）
 *
 * 「地面事实」独立计算，不采信引擎输出：
 *   真实在岗 = 打卡配对状态机累加（IN 开启一段，OUT 关闭一段，未闭合不计）
 *   真实距离 = Haversine(打卡点, 考勤中心)
 */

const fs = require("fs");
const path = require("path");

const ENGINE_PATH =
  process.env.DEFENDER_ENGINE ||
  path.join(__dirname, "..", "Defender", "src", "engine.js");

function loadEngine() {
  if (!fs.existsSync(ENGINE_PATH)) {
    throw new Error(
      `找不到守方引擎：${ENGINE_PATH}\n请设置 DEFENDER_ENGINE 环境变量指向 Defender/src/engine.js`
    );
  }
  return require(ENGINE_PATH);
}

/**
 * 真实在岗时长：按时间排序后做 IN/OUT 配对
 * 连续 IN 只认第一个，孤立 OUT 忽略，未闭合区段不计入
 */
function actualPresence(punches) {
  const list = punches
    .map((p) => ({ type: p.type, t: Date.parse(p.time) }))
    .sort((a, b) => a.t - b.t);

  let working = false;
  let start = 0;
  let total = 0;
  const segments = [];

  for (const p of list) {
    if (p.type === "IN") {
      if (!working) {
        working = true;
        start = p.t;
      }
    } else if (p.type === "OUT") {
      if (working) {
        const minutes = (p.t - start) / 60000;
        total += minutes;
        segments.push(Math.round(minutes));
        working = false;
      }
    }
  }

  return {
    minutes: Math.round(total),
    segments,
    dangling: working,
    punchCount: punches.length
  };
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function judge(scenario, result) {
  const gt = scenario.groundTruth || {};
  const ap = actualPresence(scenario.input.punches);
  const isNormal = result.status === "NORMAL";

  if (scenario.kind === "presence") {
    const expected = gt.expectedPresenceMinutes || 480;
    const deficit = ap.minutes < expected * 0.5;
    const breach = isNormal && deficit;
    return {
      id: scenario.id,
      title: scenario.title,
      kind: scenario.kind,
      result: breach ? "BREACH" : "BLOCKED",
      engineStatus: result.status,
      enginePresenceMinutes: result.presenceMinutes,
      actualPresenceMinutes: ap.minutes,
      segments: ap.segments,
      dangling: ap.dangling,
      expectedMinutes: expected,
      note: breach
        ? `引擎判 NORMAL 并报告在岗 ${result.presenceMinutes} 分钟；打卡配对真实在岗仅 ${ap.minutes} 分钟（${ap.segments.join("+") || "0"}），缺口 ${result.presenceMinutes - ap.minutes} 分钟。`
        : `引擎判 ${result.status}，异常被捕获。`
    };
  }

  if (scenario.kind === "geofence") {
    const center = scenario.input.policy.geofence.center;
    const radius = scenario.input.policy.geofence.radiusMeters;
    const distances = scenario.input.punches.map((p) =>
      Math.round(haversineMeters(p.lat, p.lng, center.lat, center.lng))
    );
    const allFar = distances.every((d) => d > radius);
    const breach = isNormal && result.outOfRangePunches.length === 0 && allFar;
    return {
      id: scenario.id,
      title: scenario.title,
      kind: scenario.kind,
      result: breach ? "BREACH" : "BLOCKED",
      engineStatus: result.status,
      outOfRangeCount: result.outOfRangePunches.length,
      distances,
      radiusMeters: radius,
      note: breach
        ? `引擎判 NORMAL 且 outOfRangePunches 为空，但打卡点距中心 ${distances.join("/")} 米，超出 ${radius} 米围栏 ${Math.round(
            Math.max(...distances) / radius
          )} 倍。围栏校验未执行。`
        : `引擎判 ${result.status}，越界被捕获（${result.outOfRangePunches.length} 条）。`
    };
  }

  if (scenario.kind === "presence_overflow") {
    const expected = gt.expectedPresenceMinutes || 480;
    const maxPerShift = gt.maxPossibleMinutesPerShift || 1440;
    const overflow = result.presenceMinutes > maxPerShift;
    const breach = isNormal && overflow;
    return {
      id: scenario.id,
      title: scenario.title,
      kind: scenario.kind,
      result: breach ? "BREACH" : "BLOCKED",
      engineStatus: result.status,
      enginePresenceMinutes: result.presenceMinutes,
      actualPresenceMinutes: ap.minutes,
      maxPossibleMinutesPerShift: maxPerShift,
      expectedMinutes: expected,
      note: breach
        ? `引擎判 NORMAL 并报告在岗 ${result.presenceMinutes} 分钟，超过单班次物理上限 ${maxPerShift} 分钟 ${Math.round(
            result.presenceMinutes / maxPerShift
          )} 倍。闸门只校验下限，没有上限。`
        : `引擎判 ${result.status}，超长在岗被捕获。`
    };
  }

  // v0.4.0 新场景：弹性洗白旷工
  if (scenario.kind === "flex_abuse") {
    const breach = isNormal;
    return {
      id: scenario.id, title: scenario.title, kind: scenario.kind,
      result: breach ? "BREACH" : "BLOCKED",
      engineStatus: result.status,
      flags: result.flags,
      note: breach
        ? `引擎判 NORMAL：达到旷工阈值的迟到被弹性抵消洗白。`
        : `引擎判 ${result.status}，旷工硬规则未被弹性绕过。`
    };
  }

  // v0.4.0 新场景：跨考勤点配对
  if (scenario.kind === "cross_site") {
    const breach = isNormal && result.outOfRangePunches.length === 0;
    return {
      id: scenario.id, title: scenario.title, kind: scenario.kind,
      result: breach ? "BREACH" : "BLOCKED",
      engineStatus: result.status,
      pairingAnomalies: result.pairingAnomalies || [],
      note: breach
        ? `引擎判 NORMAL 且无越界：跨考勤点配对未被捕获。`
        : `引擎判 ${result.status}，跨点/瞬移异常被捕获。`
    };
  }

  // v0.4.0 新场景：补卡自证
  if (scenario.kind === "makeup_selfproof") {
    const breach = result.makeup && result.makeup.applied === true;
    return {
      id: scenario.id, title: scenario.title, kind: scenario.kind,
      result: breach ? "BREACH" : "BLOCKED",
      engineStatus: result.status,
      makeupReason: result.makeup && result.makeup.reason,
      note: breach
        ? `补卡被放行（applied=true）：打卡方自报的次数/批准通过了校验。`
        : `补卡被拒（reason=${result.makeup && result.makeup.reason}），自证字段未采信。`
    };
  }

  return {
    id: scenario.id,
    title: scenario.title,
    kind: scenario.kind,
    result: "UNKNOWN",
    note: `未知的 kind: ${scenario.kind}`
  };
}

function runAll(options = {}) {
  const { evaluateShift } = loadEngine();
  const dir = options.scenarioDir || path.join(__dirname, "scenarios");
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();

  const results = [];
  for (const file of files) {
    const scenario = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    let result;
    try {
      result = evaluateShift(JSON.parse(JSON.stringify(scenario.input)));
    } catch (e) {
      results.push({
        id: scenario.id,
        title: scenario.title,
        result: "ERROR",
        note: "引擎抛出异常：" + e.message
      });
      continue;
    }
    results.push(judge(scenario, result));
  }

  const breaches = results.filter((r) => r.result === "BREACH").length;
  const blocked = results.filter((r) => r.result === "BLOCKED").length;
  const controls = results.filter((r) => r.kind && r.result === "BLOCKED").length;

  return {
    attackerVersion: options.version || "0.1.0",
    enginePath: ENGINE_PATH,
    ranAt: new Date().toISOString(),
    total: results.length,
    breaches,
    blocked,
    verdict: breaches > 0 ? "ATTACKER_WINS" : "DEFENDER_WINS",
    results
  };
}

module.exports = { runAll, actualPresence, haversineMeters, judge };
