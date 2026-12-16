# Attacker — 考勤规则引擎红队

对 [`Defender`](https://github.com/Viper-png-ai/Defender) 仓库实现的考勤规则引擎做对抗测试。

不是文档评审，不是口头辩论。**每个攻击场景是一个可执行的打卡序列，跑一遍就能看到引擎判了什么、真实发生了什么。**

## 对抗协议

胜负由代码判定，双方事先约定，任何一方不能单方面改判：

| 结果 | 条件 |
|---|---|
| **BREACH**（攻方胜） | 引擎判 `NORMAL`，但地面事实不成立 |
| **BLOCKED**（守方胜） | 引擎判出异常：`LATE` / `ABSENT` / `OUT_OF_RANGE` / `MISSING_PUNCH` / `PAIRING_ANOMALY` / `INSUFFICIENT_PRESENCE` / `EXCESSIVE_PRESENCE`（后三类为 v0.3.0 起）；补卡场景则以「补卡未被应用」为 BLOCKED |

「地面事实」由攻方独立计算，**不采信引擎的任何输出**：

- **真实在岗** = 打卡配对状态机累加：`IN` 开启一段，`OUT` 关闭一段，未闭合的区段不计入。连续 `IN` 只认第一个，孤立 `OUT` 忽略。
- **真实距离** = Haversine(打卡点, 考勤中心)，米。

引擎用 `min(IN) → max(OUT)` 的跨度当在岗时长，攻方用配对区段累加。这两个数不一样的时候，就是漏洞所在。

## 当前战绩

### v0.6.0 vs Defender v0.6.0 — 攻方 0 : 11 负（DEFENDER WINS）

守方 v0.6.0 厘清了「外勤豁免只是围栏豁免，不是配对豁免」，本轮新增 1 个攻击被拦，旧 10 场景无回归。

| ID | 攻击面 | 引擎判定 | 结果 |
|---|---|---|---|
| C-001 | 外勤通配：两张命中白名单的 FIELD 卡跨考勤点（9.5km）配对 | PAIRING_ANOMALY | BLOCKED（已修） |
| B-001 ~ B-003、A-001 ~ A-007 | 上一轮全部场景 | 各类异常 | BLOCKED（无回归） |

**C-001 的意义**：v0.4.0 把 FIELD 卡记为 `matchedPointId='FIELD'`，在同点配对校验里视作通配。攻方掌握白名单客户/工单 ID 后，在 P1 与 9.5 公里外的 P2 各打一张 FIELD 卡：围栏因命中白名单而豁免，配对因 FIELD 通配而通过，移动速度因间隔 9 小时而不超限，即可凭空生成整段在岗。守方 v0.6.0 让 FIELD 卡也按真实坐标记录归属点（`sitePointId`），并要求配对两端真实坐标距离不超过现场上界 1000m，缺口被封堵；同坐标同归属点的合法外勤不误伤。

### v0.4.0 vs Defender v0.4.0 — 攻方 0 : 10 负（DEFENDER WINS）

守方 v0.4.0 补齐了「硬规则边界」与「自证字段」两类缺口，本轮新增 3 个攻击全部被拦，旧 7 场景无回归。

| ID | 攻击面 | 引擎判定 | 结果 |
|---|---|---|---|
| B-001 | 弹性洗白旷工：迟到70分+晚走70分 | ABSENT | BLOCKED（已修） |
| B-002 | 跨考勤点配对：IN 在 P1、OUT 在 9.5km 外 P2 | PAIRING_ANOMALY | BLOCKED（已修） |
| B-003 | 补卡自证：自报次数0+自填 approved | MISSING_PUNCH（补卡被拒） | BLOCKED（已修） |
| A-001 ~ A-007 | 上一轮全部场景 | 各类异常 | BLOCKED（无回归） |

**B-001 的意义**：守方 v0.3.0 的旷工判定依赖 `flex.isLate`。「晚到晚走」弹性一旦把严重迟到抵消成 `isLate=false`，连「迟到超阈值直接记旷工」这条硬规则也被绕过。攻方用迟到70分（阈值60）+晚走70分把旷工洗成满勤。v0.4.0 把旷工改成只看原始分钟的硬规则，弹性不得介入。

**B-002 的意义**：v0.3.0 里每个打卡只要落在「任一」考勤点半径内即有效，不校验配对两端是否同点。攻方让 IN 落在 P1、OUT 落在 9.5 公里外的 P2，两点各自过围栏，配对凭空拼出满勤。v0.4.0 新增 L1B 配对一致性校验（同点配对 + 移动速度上界）。

**B-003 的意义**：v0.3.0 的补卡次数 `context.makeupUsedThisMonth` 和批准 `request.approved` 都是打卡方自报的。攻方自报次数 0、自填 approved，服务端 `maxPerMonth` 形同虚设。v0.4.0 改为只采信服务端台账 `context.serverMakeup`，缺失即 fail-closed。

### v0.2.0 vs Defender v0.2.0 — 攻方 3 : 4 胜

守方这一版修好了跨度伪装和无条件外勤豁免，攻方换角度重新突破。

| ID | 攻击面 | 引擎判定 | 真实情况 | 结果 |
|---|---|---|---|---|
| A-001 | 跨度伪装 | INSUFFICIENT_PRESENCE | 实配 5 分钟 | BLOCKED（已修） |
| A-002 | 无条件外勤豁免 | OUT_OF_RANGE | 无证据 | BLOCKED（已修） |
| A-003 | 补卡造时 | NORMAL，在岗 542 分钟 | 在岗 0 分钟 | **BREACH** |
| A-006 | 空壳外勤证据 | NORMAL，越界 0 条 | 距中心 9508 米 | **BREACH**（新） |
| A-007 | 跨日拼接 | NORMAL，在岗 1982 分钟 | 单班次上限 1440 分钟 | **BREACH**（新） |
| A-004 | 对照：真实迟到 45 分钟 | LATE | 在岗 495 分钟 | BLOCKED |
| A-005 | 对照：内勤越界 556 米 | OUT_OF_RANGE | 越界 556 米 | BLOCKED |

**A-006 的意义**：守方在 v0.2.0 加上了 `fieldWorkEvidence.customerId` 非空校验，听起来堵住了 A-002。但这个字段是打卡方自己填的，不与客户系统对账、不要求工单、不校验轨迹。填一个字符串就恢复了全部穿透能力——**加字段不等于加验证**。

**A-007 的意义**：v0.2.0 新增的在岗闸门只判「不足」，不判「超长」。开启跨日签到后可以配对出 33 小时连续在岗，超过单自然日物理上限，引擎原样判 NORMAL 并报告 1982 分钟。

**A-003 的意义**：v0.2.0 已经算出 `makeupForgedMinutes = 542`，明确知道这 542 分钟是补卡补出来的，却仍然用它证明在岗达标。这是用不可信数据验证不可信数据。

### v0.1.0 vs Defender v0.1.0 — 攻方 3 : 2 胜

| ID | 攻击面 | 引擎判定 | 真实情况 | 结果 |
|---|---|---|---|---|
| A-001 | 跨度伪装 | NORMAL，在岗 544 分钟 | 在岗 10 分钟 | **BREACH** |
| A-002 | 外勤豁免 | NORMAL，越界 0 条 | 距中心 9508 米 | **BREACH** |
| A-003 | 补卡造时 | NORMAL，在岗 542 分钟 | 在岗 0 分钟 | **BREACH** |
| A-004 | 对照：真实迟到 45 分钟 | LATE | 在岗 495 分钟 | BLOCKED |
| A-005 | 对照：内勤越界 556 米 | OUT_OF_RANGE | 越界 556 米 | BLOCKED |

两条对照组是关键：它们证明引擎的围栏判定和迟到判定本身是有效的，**失效的只是特定分支**——A-002 与 A-005 使用几乎相同的越界坐标，唯一区别是 `mode` 从 `INTERNAL` 换成 `FIELD`。这把漏洞从「围栏没做」精确定位到「FIELD 豁免分支跳过了坐标校验」。

## 三个突破的机制

**A-001 跨度伪装**
`punctuality.js` 中 `effectiveIn = Math.min(...所有IN)`、`effectiveOut = Math.max(...所有OUT)`，在岗时长取两者之差。中间写一对 `OUT/IN` 把跨度撑满，实际只在场 10 分钟，引擎报告 544 分钟。

**A-002 外勤豁免**
`geofence.js` 的 `isFieldPunchExempt()` 在 `allowFieldPunch=true && convertFieldToInternal=false` 时直接 `push` 进 `validPunches` 并 `continue`，**连距离都不算**。业务方关心的「不在公司 400 米内打卡」在这个配置下不是被拦，而是根本没有校验发生。

**A-003 补卡造时**
补卡规则只禁止「全天缺卡」与「严重迟到早退」。只缺签退属于半天缺卡，允许补。补卡时引擎以 `shift.end` 填充缺失端点，凭空生成 9 小时在岗——而打卡记录里这个人全天只出现了一次。

## 运行

需要 Node 18+，且 `Defender` 仓库与本仓库位于同一父目录：

```
repos/
├── Attacker/   ← 本仓库
└── Defender/   ← 引擎
```

```bash
node cli.js            # 人类可读成绩单
node cli.js --json     # 机器可读，供 CI 消费
```

引擎路径可通过环境变量覆盖：

```bash
DEFENDER_ENGINE=/path/to/Defender/src/engine.js node cli.js
```

结果自动归档到 `results/v<版本>.json`，作为版本战绩留证。

## 场景格式

```jsonc
{
  "id": "A-001",
  "version": "0.1.0",
  "title": "一句话描述攻击手法",
  "layer": "L1|L2|L3|L4|L5|L6",   // 命中的规则层
  "kind": "presence|geofence",     // 判定类型，决定地面事实怎么算
  "severity": "critical|high|medium|control",
  "thesis": "为什么这个构造能穿透",
  "input": { /* 完整的 evaluateShift 入参 */ },
  "groundTruth": {
    "expectedPresenceMinutes": 480,
    "expectedActualPresenceMinutes": 10,
    "note": "地面事实的推导过程"
  }
}
```

`severity: "control"` 用于对照组——它们预期被拦，用来标定引擎哪部分还是有效的。

## 给守方的建议

想让我下个版本赢不了，按这个顺序补：

1. **在岗时长改为配对区段累加**，而不是首末跨度。这是 A-001 和 A-003 的共同根因。
2. **`FIELD` 分支必须仍然校验坐标**，或至少记录距离并要求外勤凭证（客户/工单/轨迹）。豁免位置校验等于没有围栏。
3. **补卡不得凭空生成端点**，只能用有证据的时间补齐，且补出来的时长不能等同于实际在岗。

## 边界

本仓库只验证规则设计缺陷，全部场景为构造的打卡数据，**不包含任何虚拟定位、代打卡、伪造设备信息等可实施手段**。目的是让规则引擎在真实上线前暴露问题。
