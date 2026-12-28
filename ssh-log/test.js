// 실행: node test.js
"use strict";
const assert = require("node:assert/strict");
require("./core.js");
require("./sample.js");
const { PAPER, analyze, toCsv } = globalThis.SshLog;

const line = (name, ip) => `Dec 10 06:55:48 server sshd[1]: Failed password for ${name} from ${ip} port 22 ssh2`;
const tests = {
  "예시 로그의 결과가 논문과 같다"() {
    const r = analyze(globalThis.SAMPLE_LOG);
    assert.equal(r.rows.length, PAPER.ips);
    assert.equal(r.failures, PAPER.failures);
    assert.equal(r.unread, 0);
    assert.equal(r.correlation.rho.toFixed(3), PAPER.rho.toFixed(3));
    assert.ok(Math.abs(r.correlation.low - PAPER.low) < 0.03);
    assert.ok(Math.abs(r.correlation.high - PAPER.high) < 0.03);
    const byFailures = [...r.rows].sort((a, b) => b.failures - a.failures).slice(0, 5);
    assert.deepEqual(byFailures.map((x) => [x.failures, x.users]), [[286, 10], [80, 28], [46, 19], [26, 3], [18, 7]]);
  },
  "두 기준을 합쳐 볼 순서를 정하고 유형을 나눈다"() {
    const [first, second] = analyze(globalThis.SAMPLE_LOG).rows;
    assert.deepEqual([first.failures, first.type], [80, "many"]);
    assert.deepEqual([second.failures, second.type], [286, "focus"]);
  },
  "같은 로그는 항상 같은 결과가 나온다"() {
    assert.deepEqual(analyze(globalThis.SAMPLE_LOG), analyze(globalThis.SAMPLE_LOG));
  },
  "빈 입력과 관계없는 글에도 멈추지 않는다"() {
    for (const text of ["", "안녕하세요", "\u0000\uFFFD\n\n", "Failed password", null, undefined]) {
      assert.equal(analyze(text).rows.length, 0);
    }
  },
  "읽지 못한 실패 줄을 센다"() {
    const r = analyze(`${line("root", "203.0.113.1")}\nFailed password for a b from 203.0.113.2\nFailed password for root from ::1 port 1`);
    assert.equal(r.failures, 1);
    assert.equal(r.unread, 2);
  },
  "IP가 적거나 값이 모두 같으면 비교하지 않는다"() {
    assert.equal(analyze(line("root", "203.0.113.1")).correlation.status, "few");
    const same = [1, 2, 3, 4, 5, 6].map((n) => line("root", `203.0.113.${n}`)).join("\n");
    assert.equal(analyze(same).correlation.status, "flat");
  },
  "표 파일에서 수식으로 읽힐 이름을 막는다"() {
    assert.match(toCsv(analyze(line("=1+1", "203.0.113.1")).rows), /,'=1\+1,/);
  },
};

let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try {
    run();
    console.log(`통과  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`실패  ${name}\n${error.message}`);
  }
}
console.log(`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length} 통과`);
process.exitCode = failed ? 1 : 0;
