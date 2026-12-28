// 로그를 읽고 계산하는 부분. 화면(app.js)과 시험(test.js)이 함께 쓴다.
"use strict";

(function () {
  // 논문의 읽기 규칙과 같다 (과제 10 scripts/analyze.py).
  const FAILED = /Failed password for (?:invalid user )?\s*(\S+) from (\d+\.\d+\.\d+\.\d+)/;

  // 논문의 결과 값 (과제 10 results/result.json).
  const PAPER = { ips: 23, failures: 520, rho: 0.735, low: 0.416, high: 0.917 };

  const MIN_FAILURES = 3; // 논문의 추가 확인에서 쓴 기준과 같다.
  const FOCUS_SHARE = 0.8; // 앱에서 정한 기준
  const MIN_IPS_TO_COMPARE = 5; // 앱에서 정한 기준

  const TYPES = {
    many: "여러 이름형",
    focus: "한 이름 집중형",
    few: "기록 적음",
  };

  function parse(text) {
    const byIp = new Map();
    let failures = 0;
    let unread = 0;
    let repeated = 0;
    for (const line of String(text).split(/\r?\n/)) {
      if (!line.includes("Failed password")) continue;
      const match = FAILED.exec(line);
      if (!match) {
        unread += 1;
        continue;
      }
      if (/message repeated \d+ times/.test(line)) repeated += 1;
      const [, name, ip] = match;
      if (!byIp.has(ip)) byIp.set(ip, new Map());
      const names = byIp.get(ip);
      names.set(name, (names.get(name) || 0) + 1);
      failures += 1;
    }
    return { byIp, failures, unread, repeated };
  }

  function typeOf(failures, topShare) {
    if (failures < MIN_FAILURES) return "few";
    return topShare >= FOCUS_SHARE ? "focus" : "many";
  }

  // 큰 값이 1위. 값이 같으면 순위도 같다.
  function rankDescending(values) {
    const sorted = [...values].sort((a, b) => b - a);
    const first = new Map();
    sorted.forEach((value, index) => {
      if (!first.has(value)) first.set(value, index + 1);
    });
    return values.map((value) => first.get(value));
  }

  function compareIp(a, b) {
    const x = a.split(".").map(Number);
    const y = b.split(".").map(Number);
    for (let i = 0; i < 4; i += 1) {
      if (x[i] !== y[i]) return x[i] - y[i];
    }
    return 0;
  }

  function buildRows(byIp) {
    const rows = [...byIp].map(([ip, names]) => {
      const list = [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      const failures = list.reduce((sum, [, count]) => sum + count, 0);
      const topShare = list[0][1] / failures;
      return {
        ip,
        failures,
        users: list.length,
        names: list,
        topName: list[0][0],
        topShare,
        type: typeOf(failures, topShare),
      };
    });
    const failureRanks = rankDescending(rows.map((r) => r.failures));
    const userRanks = rankDescending(rows.map((r) => r.users));
    rows.forEach((row, i) => {
      row.failureRank = failureRanks[i];
      row.userRank = userRanks[i];
    });
    rows.sort(
      (a, b) =>
        a.failureRank + a.userRank - (b.failureRank + b.userRank) ||
        b.failures - a.failures ||
        compareIp(a.ip, b.ip)
    );
    rows.forEach((row, i) => {
      row.order = i + 1;
    });
    return rows;
  }

  // 같은 값에는 평균 순위를 준다.
  function averageRanks(values) {
    const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
    const ranks = new Array(values.length);
    let start = 0;
    while (start < order.length) {
      let end = start;
      while (end + 1 < order.length && values[order[end + 1]] === values[order[start]]) end += 1;
      for (let i = start; i <= end; i += 1) ranks[order[i]] = (start + end) / 2 + 1;
      start = end + 1;
    }
    return ranks;
  }

  // 스피어만 순위상관계수. 모든 값이 같으면 계산할 수 없어 null을 돌려준다.
  function spearman(x, y) {
    const a = averageRanks(x);
    const b = averageRanks(y);
    const mean = (x.length + 1) / 2;
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i < a.length; i += 1) {
      ab += (a[i] - mean) * (b[i] - mean);
      aa += (a[i] - mean) ** 2;
      bb += (b[i] - mean) ** 2;
    }
    return aa === 0 || bb === 0 ? null : ab / Math.sqrt(aa * bb);
  }

  // 시작 값을 고정한 난수(mulberry32). 같은 로그면 항상 같은 구간이 나온다.
  function seededRandom(seed) {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function percentile(sorted, p) {
    const position = (sorted.length - 1) * p;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
  }

  // 논문처럼 다시 뽑기 10,000번으로 95% 신뢰구간을 구한다. IP가 많으면 횟수를 줄인다.
  function correlate(rows) {
    if (rows.length < MIN_IPS_TO_COMPARE) return { status: "few" };
    const x = rows.map((r) => r.users);
    const y = rows.map((r) => r.failures);
    const rho = spearman(x, y);
    if (rho === null) return { status: "flat" };
    const n = rows.length;
    const rounds = Math.max(200, Math.min(10000, Math.floor(1000000 / n)));
    const random = seededRandom(42);
    const values = [];
    const sx = new Array(n);
    const sy = new Array(n);
    for (let round = 0; round < rounds; round += 1) {
      for (let i = 0; i < n; i += 1) {
        const pick = Math.floor(random() * n);
        sx[i] = x[pick];
        sy[i] = y[pick];
      }
      const value = spearman(sx, sy);
      if (value !== null) values.push(value);
    }
    values.sort((a, b) => a - b);
    const low = percentile(values, 0.025);
    const high = percentile(values, 0.975);
    return { status: low > 0 ? "same" : "unclear", rho, low, high, rounds };
  }

  function analyze(text) {
    const { byIp, failures, unread, repeated } = parse(text);
    const rows = buildRows(byIp);
    return { rows, failures, unread, repeated, correlation: correlate(rows) };
  }

  // 엑셀이 수식으로 읽을 수 있는 글자로 시작하면 앞에 '를 붙인다.
  function csvCell(value) {
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function toCsv(rows) {
    const head = ["볼 순서", "IP", "실패 횟수", "사용자명 수", "유형", "가장 많이 시도한 이름", "그 이름의 비율(%)"];
    const body = rows.map((r) => [
      r.order, r.ip, r.failures, r.users, TYPES[r.type], r.topName, Math.round(r.topShare * 100),
    ]);
    return "\uFEFF" + [head, ...body].map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  globalThis.SshLog = { PAPER, TYPES, MIN_IPS_TO_COMPARE, analyze, toCsv, spearman };
})();
