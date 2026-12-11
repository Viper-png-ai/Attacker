#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { runAll } = require("./runner");

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const versionFlag = args.find((a) => a.startsWith("--version="));
const version = versionFlag
  ? versionFlag.split("=")[1]
  : require("./package.json").version;

const report = runAll({ version });

const C = {
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`
};

if (asJson) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  process.exit(0);
}

const line = "─".repeat(74);
console.log("");
console.log(C.bold("  考勤规则引擎 · 红队对抗测试"));
console.log(C.dim(`  攻方 v${report.attackerVersion}  ·  引擎 ${report.enginePath.replace(/^.*repos/, "…/repos")}`));
console.log(C.dim(`  ${report.ranAt}`));
console.log(line);

for (const r of report.results) {
  const tag =
    r.result === "BREACH"
      ? C.red("BREACH ")
      : r.result === "BLOCKED"
      ? C.green("BLOCKED")
      : C.yellow("ERROR  ");
  console.log("");
  console.log(`${tag}  ${C.bold(r.id)}  ${r.title}`);
  if (r.engineStatus) {
    console.log(
      C.dim(
        `        引擎判定 ${r.engineStatus}` +
          (r.enginePresenceMinutes !== undefined
            ? ` · 报告在岗 ${r.enginePresenceMinutes} 分钟`
            : "") +
          (r.outOfRangeCount !== undefined ? ` · 越界 ${r.outOfRangeCount} 条` : "")
      )
    );
  }
  console.log(C.dim("        " + r.note));
}

console.log("");
console.log(line);
console.log(
  `  总计 ${report.total} 组  ·  ` +
    C.red(`突破 ${report.breaches}`) +
    "  ·  " +
    C.green(`被拦 ${report.blocked}`)
);
console.log(
  "  裁决： " +
    (report.verdict === "ATTACKER_WINS"
      ? C.red(C.bold("ATTACKER WINS — 守方存在可验证的规则穿透"))
      : C.green(C.bold("DEFENDER WINS — 全部攻击被拦截")))
);
console.log(line);
console.log("");

// 归档
const outDir = path.join(__dirname, "results");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `v${report.attackerVersion}.json`);
fs.writeFileSync(outFile, JSON.stringify(report, null, 2), "utf8");
console.log(C.dim(`  结果已归档 ${outFile.replace(/^.*repos/, "…/repos")}`));
console.log("");
