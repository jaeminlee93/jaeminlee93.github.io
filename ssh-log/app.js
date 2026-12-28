// 화면을 그리고 사용자의 동작을 처리한다. 로그 내용은 항상 글자로만 넣는다(HTML로 해석하지 않음).
"use strict";

(function () {
  const { PAPER, TYPES, MIN_IPS_TO_COMPARE, analyze, toCsv } = globalThis.SshLog;
  const MAX_FILE_MB = 20;
  const MAX_TABLE_ROWS = 100;
  const SVG = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);

  let result = null;
  let selectedIp = null;

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  }

  function svg(tag, attributes = {}, text) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const format = (number) => number.toLocaleString("ko-KR");

  function showMessage(text, isError = false) {
    $("message").textContent = text;
    $("message").classList.toggle("error", isError);
  }

  function run(text) {
    if (!text.trim()) {
      $("result").hidden = true;
      showMessage("로그가 비어 있습니다. 로그를 붙여 넣거나 '예시 불러오기'를 눌러 주세요.", true);
      return;
    }
    const next = analyze(text);
    if (next.rows.length === 0) {
      $("result").hidden = true;
      showMessage(
        next.unread > 0
          ? `로그인 실패 줄 ${format(next.unread)}개를 찾았지만 IP나 사용자명을 읽지 못했습니다. 이 앱은 IPv4 주소만 읽습니다.`
          : "SSH 로그인 실패 기록을 찾지 못했습니다. 'Failed password for 이름 from IP'가 들어 있는 줄이 필요합니다.",
        true
      );
      return;
    }
    result = next;
    result.isSample = text === globalThis.SAMPLE_LOG;
    selectedIp = next.rows[0].ip;
    const notes = [];
    if (next.unread > 0) notes.push(`실패 줄 ${format(next.unread)}개는 읽지 못해 뺐습니다.`);
    if (next.repeated > 0) {
      notes.push(`'여러 번 반복됨'으로 묶인 줄 ${format(next.repeated)}개는 논문과 같이 한 번으로 셌습니다. 실제 실패는 더 많을 수 있습니다.`);
    }
    showMessage(["정리했습니다.", ...notes].join(" "));
    render();
    $("result").hidden = false;
    $("step2").focus({ preventScroll: true });
    $("step2").scrollIntoView({ block: "start" });
  }

  function render() {
    const { rows, failures } = result;
    $("summary").textContent = `IP ${format(rows.length)}개에서 로그인 실패 ${format(failures)}번을 찾았습니다. ${rows[0].ip}부터 보세요.`;
    renderChart();
    renderTable();
    renderDetail();
    renderComparison();
  }

  function select(ip) {
    selectedIp = ip;
    renderDetail();
    for (const row of $("rows").children) row.classList.toggle("selected", row.dataset.ip === ip);
    for (const mark of $("chart").querySelectorAll(".mark")) {
      mark.setAttribute("aria-pressed", String(mark.ips.includes(ip)));
    }
  }

  function niceTicks(max) {
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find((s) => max / s <= 6) || Math.ceil(max / 6);
    const ticks = [];
    for (let value = 0; value < max + step; value += step) ticks.push(value);
    return ticks;
  }

  function renderChart() {
    const chart = $("chart");
    const box = { left: 58, right: 504, top: 14, bottom: 306 };
    const xTicks = niceTicks(result.rows.reduce((max, r) => Math.max(max, r.users), 1));
    const maxFailures = result.rows.reduce((max, r) => Math.max(max, r.failures), 1);
    const decades = Math.max(1, Math.ceil(Math.log10(maxFailures + 1)));
    const x = (value) => box.left + (value / xTicks[xTicks.length - 1]) * (box.right - box.left);
    const y = (value) => box.bottom - 12 - (Math.log10(value) / decades) * (box.bottom - 12 - box.top);
    chart.replaceChildren();

    for (let power = 0; power <= decades; power += 1) {
      const value = 10 ** power;
      chart.append(
        svg("line", { class: "grid", x1: box.left, x2: box.right, y1: y(value), y2: y(value) }),
        svg("text", { x: box.left - 8, y: y(value) + 4, "text-anchor": "end" }, format(value))
      );
    }
    chart.append(svg("line", { class: "axis", x1: box.left, x2: box.right, y1: box.bottom, y2: box.bottom }));
    for (const value of xTicks) {
      chart.append(svg("text", { x: x(value), y: box.bottom + 20, "text-anchor": "middle" }, format(value)));
    }
    chart.append(
      svg("text", { x: (box.left + box.right) / 2, y: 350, "text-anchor": "middle" }, "사용자명 수"),
      svg("text", { x: 14, y: 160, "text-anchor": "middle", transform: "rotate(-90 14 160)" }, "실패 횟수 (10배씩 커지는 눈금)")
    );

    // 같은 자리에 겹치는 IP는 점 하나로 묶고 개수를 알려 준다.
    const groups = new Map();
    for (const row of result.rows) {
      const key = `${row.users}|${row.failures}|${row.type}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const group of [...groups.values()].reverse()) {
      const [row] = group;
      const label = group.length > 1 ? `${row.ip} 외 ${format(group.length - 1)}개` : row.ip;
      const mark = svg("g", {
        class: "mark",
        transform: `translate(${x(row.users)} ${y(row.failures)})`,
        tabindex: 0,
        role: "button",
        "aria-label": `${label}, 실패 ${row.failures}번, 사용자명 ${row.users}개, ${TYPES[row.type]}`,
        "aria-pressed": String(group.some((r) => r.ip === selectedIp)),
      });
      mark.ips = group.map((r) => r.ip);
      mark.append(
        svg("circle", { class: "hit", r: 14 }),
        row.type === "focus"
          ? svg("path", { class: "focus", d: "M0-7 7 0 0 7-7 0Z" })
          : svg("circle", { class: row.type, r: row.type === "few" ? 5 : 6 }),
        svg("circle", { class: "ring", r: 11 })
      );
      const showTip = () => {
        const tip = $("tip");
        tip.replaceChildren(
          el("b", { textContent: label }),
          el("span", { textContent: `실패 ${format(row.failures)}번 · 사용자명 ${format(row.users)}개` })
        );
        tip.hidden = false;
        const half = tip.offsetWidth / 2;
        const width = chart.clientWidth;
        tip.style.left = `${Math.min(width - half, Math.max(half, (x(row.users) / 520) * width))}px`;
        tip.style.top = `${(y(row.failures) / 360) * chart.clientHeight}px`;
      };
      const hideTip = () => {
        $("tip").hidden = true;
      };
      mark.addEventListener("mouseenter", showTip);
      mark.addEventListener("mouseleave", hideTip);
      mark.addEventListener("focus", showTip);
      mark.addEventListener("blur", hideTip);
      mark.addEventListener("click", () => select(row.ip));
      mark.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select(row.ip);
        }
      });
      chart.append(mark);
    }
  }

  function renderTable() {
    const key = $("sort").value;
    const rows = [...result.rows];
    if (key !== "order") rows.sort((a, b) => b[key] - a[key] || a.order - b.order);
    $("rows").replaceChildren(
      ...rows.slice(0, MAX_TABLE_ROWS).map((row) => {
        const button = el("button", { type: "button", textContent: row.ip });
        button.addEventListener("click", () => {
          select(row.ip);
          $("detail").scrollIntoView({ block: "nearest" });
        });
        const line = el(
          "tr",
          { className: row.ip === selectedIp ? "selected" : "" },
          el("td", { className: "num", textContent: row.order }),
          el("td", {}, button),
          el("td", { className: "num", textContent: format(row.failures) }),
          el("td", { className: "num", textContent: format(row.users) }),
          el("td", {}, el("span", { className: `badge t-${row.type}`, textContent: TYPES[row.type] }))
        );
        line.dataset.ip = row.ip;
        return line;
      })
    );
    $("table-note").textContent =
      rows.length > MAX_TABLE_ROWS ? `앞의 ${MAX_TABLE_ROWS}개만 보입니다. 전체 ${format(rows.length)}개는 아래에서 내려받을 수 있습니다.` : "";
  }

  function explain(row) {
    const share = Math.round(row.topShare * 100);
    if (row.type === "few") return "실패가 2번 이하라 어떤 방식인지 말하기 어렵습니다. 다른 IP를 먼저 보세요.";
    if (row.type === "focus") {
      return `시도의 ${share}%가 '${row.topName}' 하나에 몰려 있습니다. 이 계정이 서버에 실제로 있는지, 비밀번호 로그인이 꼭 필요한지 확인해 보세요.`;
    }
    return `이름 ${format(row.users)}개를 바꿔 가며 시도했습니다. 이 중 서버에 실제로 있는 계정이 있는지 확인해 보세요.`;
  }

  function renderDetail() {
    const row = result.rows.find((r) => r.ip === selectedIp);
    const top = row.names.slice(0, 5);
    const bars = el(
      "ul",
      { className: "bars" },
      ...top.map(([name, count]) =>
        el(
          "li",
          {},
          el("span", { className: "name", textContent: name, title: name }),
          el("progress", { max: row.failures, value: count, ariaHidden: "true" }),
          el("span", { className: "count", textContent: `${format(count)}번` })
        )
      )
    );
    $("detail").replaceChildren(
      el("h3", { textContent: row.ip }),
      el("span", { className: `badge t-${row.type}`, textContent: TYPES[row.type] }),
      el("p", {
        textContent: `실패 ${format(row.failures)}번 (${format(row.failureRank)}위), 사용자명 ${format(row.users)}개 (${format(row.userRank)}위)로 볼 순서는 ${format(row.order)}번째입니다.`,
      }),
      el("p", { textContent: explain(row) }),
      el("h4", { textContent: row.users > top.length ? `많이 시도한 이름 (${format(row.users)}개 중 5개)` : "시도한 이름" }),
      bars
    );
  }

  function renderComparison() {
    const { rows, failures, correlation: c } = result;
    const known = c.status === "same" || c.status === "unclear";
    $("verdict").textContent = result.isSample ? "예시는 논문과 같은 기록이라 결과도 같습니다. 내 로그를 넣으면 논문과 비교할 수 있습니다." : {
      same: "내 로그에서도 논문처럼 사용자명이 많은 IP일수록 실패가 많은 경향이 보입니다.",
      unclear: "내 로그에서는 사용자명 수와 실패 횟수가 함께 늘어난다고 말하기 어렵습니다.",
      few: `IP가 ${MIN_IPS_TO_COMPARE}개보다 적어 논문과 비교하지 않았습니다.`,
      flat: "모든 IP의 값이 같아 순위를 비교할 수 없습니다.",
    }[c.status];
    const lines = [
      ["실패한 IP 수", format(rows.length), format(PAPER.ips)],
      ["실패 횟수", format(failures), format(PAPER.failures)],
      ["순위상관", known ? c.rho.toFixed(2) : "계산하지 않음", PAPER.rho.toFixed(2)],
      ["95% 신뢰구간", known ? `${c.low.toFixed(2)} ~ ${c.high.toFixed(2)}` : "계산하지 않음", `${PAPER.low.toFixed(2)} ~ ${PAPER.high.toFixed(2)}`],
    ];
    $("compare").replaceChildren(
      ...lines.map(([name, mine, paper]) =>
        el("tr", {}, el("th", { scope: "row", textContent: name }), el("td", { textContent: mine }), el("td", { textContent: paper }))
      )
    );
  }

  $("use-sample").addEventListener("click", () => {
    $("log").value = globalThis.SAMPLE_LOG;
    run(globalThis.SAMPLE_LOG);
  });
  $("run").addEventListener("click", () => run($("log").value));
  $("clear").addEventListener("click", () => {
    $("log").value = "";
    $("result").hidden = true;
    result = null;
    showMessage("");
    $("log").focus();
  });
  $("pick-file").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", async () => {
    const [file] = $("file").files;
    $("file").value = "";
    if (!file) return;
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      showMessage(`파일이 ${MAX_FILE_MB}MB보다 큽니다. 필요한 기간만 잘라서 넣어 주세요.`, true);
      return;
    }
    try {
      const text = await file.text();
      $("log").value = text;
      run(text);
    } catch {
      showMessage("파일을 읽지 못했습니다. 다른 파일을 열거나 내용을 붙여 넣어 주세요.", true);
    }
  });
  $("sort").addEventListener("change", renderTable);
  $("download").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([toCsv(result.rows)], { type: "text/csv;charset=utf-8" }));
    const link = el("a", { href: url, download: "ssh-log-result.csv" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
})();
