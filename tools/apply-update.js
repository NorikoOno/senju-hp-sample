// 管理画面 (GAS) からの保存依頼を反映する。AI は使わない。
//
//   管理画面が inbox/<RESPONSE_ID>.json と写真 inbox/<RESPONSE_ID>-<名前>.<拡張子> を commit し、
//   GitHub Actions がこのスクリプトを RESPONSE_ID 付きで実行する。
//
//   依頼 JSON: { section, value, base }
//     section … news | topics | calendar | works | fee
//     value   … その項目の中身まるごと（管理画面で編集した後の状態）
//     base    … 管理画面が読み込んだ時点のファイルの git blob sha。今のファイルと違えば
//               「ほかの人が先に更新した」とみなして中止する
//   写真は { inbox: "<名前>" } (新しい写真) か { src: "works/…" } (既にある写真) で指定する。
//
//   結果の要約を RESULT_FILE に書く。失敗時は exit 1。
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const os = require("os");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const INBOX = path.join(ROOT, "inbox");
const RESULT = process.env.RESULT_FILE || path.join(os.tmpdir(), "result.md");
const rid = String(process.env.RESPONSE_ID || "").replace(/[^0-9A-Za-z_-]/g, "");
const out = [];
const fail = msg => { throw new Error(msg); };
const q = s => JSON.stringify(String(s ?? ""));
const str = v => String(v ?? "").trim();
const arr = v => (Array.isArray(v) ? v : []);

const SECTIONS = {
  news:     { file: "news.js",     name: "NEWS",     label: "お知らせ" },
  topics:   { file: "topics.js",   name: "TOPICS",   label: "トピックス" },
  calendar: { file: "calendar.js", name: "CALENDAR", label: "開講日カレンダー" },
  works:    { file: "works.js",    name: "WORKS",    label: "生徒の作品" },
  fee:      { file: "fee.js",      name: "FEE",      label: "料金表" },
};

function blobSha(file) {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) return null;
  const b = fs.readFileSync(p);
  return crypto.createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
}
function header(title, lines) {
  return `// ============================================================
//  ${title}
//  ・管理画面から更新されます（手で直すこともできます）
${lines.map(l => `//  ${l}`).join("\n")}
// ============================================================
`;
}
function write(file, text) { fs.writeFileSync(path.join(ROOT, file), text); }

// ---------- 写真 ----------
const inboxFiles = fs.existsSync(INBOX) ? fs.readdirSync(INBOX) : [];
function takePhoto(name, dir) {
  const stem = `${rid}-${str(name)}`;
  const f = inboxFiles.find(x => x.replace(/\.[^.]+$/, "") === stem && fs.existsSync(path.join(INBOX, x)));
  if (!f) fail(`写真が届いていません (${name})。もう一度保存してください`);
  fs.mkdirSync(path.join(ROOT, dir), { recursive: true });
  let n = 1, dest;
  do { dest = `${dir}/${String(n++).padStart(2, "0")}.jpg`; } while (fs.existsSync(path.join(ROOT, dest)));
  fs.renameSync(path.join(INBOX, f), path.join(ROOT, dest));
  return dest;
}
function photo(p, top) {
  if (p && typeof p === "object" && p.inbox) return takePhoto(p.inbox, `${top}/${rid}`);
  const src = str(p && typeof p === "object" ? p.src : p);
  if (!src.startsWith(`${top}/`) || src.includes("..")) fail(`写真の場所が正しくありません: ${src}`);
  if (!fs.existsSync(path.join(ROOT, src))) fail(`写真が見つかりません: ${src}`);
  return src;
}
// dir 以下で referenced に含まれない写真を消し、空フォルダも消す
function cleanup(top, referenced) {
  const keep = new Set(referenced);
  const walk = d => {
    const full = path.join(ROOT, d);
    if (!fs.existsSync(full)) return;
    for (const name of fs.readdirSync(full)) {
      const rel = `${d}/${name}`, p = path.join(ROOT, rel);
      if (fs.statSync(p).isDirectory()) {
        walk(rel);
        if (!fs.readdirSync(p).length) fs.rmdirSync(p);
      } else if (!/^README/i.test(name) && !keep.has(rel)) {
        fs.unlinkSync(p);
        out.removed = (out.removed || 0) + 1;
      }
    }
  };
  walk(top);
}
// 今回の依頼のファイルと、1日以上前の取り残しを inbox から消す
function cleanInbox() {
  if (!fs.existsSync(INBOX)) return;
  const now = Date.now();
  for (const f of fs.readdirSync(INBOX)) {
    if (/^README/i.test(f)) continue;
    const m = f.match(/^(\d{8})-(\d{6})/);
    const t = m ? Date.parse(`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)}T${m[2].slice(0, 2)}:${m[2].slice(2, 4)}:${m[2].slice(4)}+09:00`) : 0;
    if (f.startsWith(rid) || now - t > 24 * 3600 * 1000) fs.unlinkSync(path.join(INBOX, f));
  }
}

// ---------- 各項目 ----------
const handlers = {
  news(v) {
    const list = arr(v).map(n => ({ date: str(n && n.date), text: str(n && n.text) })).filter(n => n.text);
    write("news.js", header("お知らせ（ページ上部に表示）", [
      "・{ date: \"日付\", text: \"本文\" }  上が先に表示。date は省略可",
      "・全部消すとお知らせ欄ごと非表示になります",
    ]) + `const NEWS = [\n${list.map(n => `  { date: ${q(n.date)}, text: ${q(n.text)} },`).join("\n")}\n];\n`);
    out.push(`お知らせを保存しました（${list.length}件）。`, "", ...list.map(n => `・${n.date ? n.date + "　" : ""}${n.text}`));
  },

  topics(v) {
    const list = arr(v).map((t, i) => {
      const title = str(t && t.title);
      if (!title) fail(`トピックス ${i + 1}件目: タイトルを入れてください`);
      return { date: str(t.date), title, body: String(t.body ?? "").replace(/\r\n/g, "\n").trim(), photos: arr(t.photos).map(p => photo(p, "topics")) };
    });
    write("topics.js", header("トピックス（書道展などの話題）", [
      "・{ date, title, body, photos }  上が先に表示",
      "・body は改行そのまま表示。photos は topics/ 以下の写真",
    ]) + `const TOPICS = [\n${list.map(t => `  {
    date: ${q(t.date)},
    title: ${q(t.title)},
    body: ${q(t.body)},
    photos: [${t.photos.map(q).join(", ")}],
  },`).join("\n")}\n];\n`);
    cleanup("topics", list.flatMap(t => t.photos));
    out.push(`トピックスを保存しました（${list.length}件）。`, "", ...list.map(t => `・${t.date ? t.date + "　" : ""}${t.title}${t.photos.length ? `（写真${t.photos.length}枚）` : ""}`));
  },

  calendar(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) fail("カレンダーの形が正しくありません");
    const cal = {};
    for (const month of Object.keys(v).sort()) {
      if (!/^\d{4}-\d{2}$/.test(month)) fail(`月の形が正しくありません: ${month}`);
      const max = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
      const days = key => [...new Set(arr(v[month][key]).map(Number))].sort((a, b) => a - b).map(d => {
        if (!Number.isInteger(d) || d < 1 || d > max) fail(`${month} に ${d} 日はありません`);
        return d;
      });
      const e = { kids: days("kids"), adult: days("adult"), off: days("off"), note: str(v[month].note) };
      if (e.kids.length || e.adult.length || e.off.length || e.note) cal[month] = e;
    }
    write("calendar.js", header("開講日カレンダー", [
      "・\"年-月\" ごとに、お稽古のある日にちを数字で",
      "    kids … 幼年・小学生・中学生　adult … 高校生・大学生・一般",
      "    off  … 休講日　note … その月のひとこと",
    ]) + `const CALENDAR = {\n${Object.entries(cal).map(([m, e]) => `  ${q(m)}: {
    kids:  [${e.kids.join(", ")}],
    adult: [${e.adult.join(", ")}],
    off:   [${e.off.join(", ")}],
    note:  ${q(e.note)},
  },`).join("\n")}\n};\n`);
    out.push(`開講日カレンダーを保存しました。`, "", ...Object.entries(cal).map(([m, e]) =>
      `・${+m.slice(0, 4)}年${+m.slice(5)}月　こども: ${e.kids.join(",") || "なし"}／一般: ${e.adult.join(",") || "なし"}${e.off.length ? `／休講: ${e.off.join(",")}` : ""}`));
  },

  works(v) {
    const list = arr(v).map((ex, i) => {
      const title = str(ex && ex.title);
      if (!title) fail(`作品 ${i + 1}番目の展覧会: 展覧会名を入れてください`);
      return { title, note: str(ex.note), items: arr(ex.items).map(w => ({ src: photo(w, "works"), caption: str(w && w.caption) })) };
    }).filter(ex => ex.items.length);
    write("works.js", header("生徒の作品", [
      "・展覧会ごとに { title, note, items }、items は { src, caption }",
      "・上に書いた展覧会が先に表示されます",
    ]) + `const WORKS = [\n${list.map(ex => `  {
    title: ${q(ex.title)},
    note: ${q(ex.note)},
    items: [
${ex.items.map(w => `      { src: ${q(w.src)}, caption: ${q(w.caption)} },`).join("\n")}
    ],
  },`).join("\n")}\n];\n`);
    cleanup("works", list.flatMap(ex => ex.items.map(w => w.src)));
    out.push(`生徒の作品を保存しました（${list.length}展・${list.reduce((n, ex) => n + ex.items.length, 0)}点）。`, "",
      ...list.map(ex => `・${ex.title}（${ex.items.length}点）`));
  },

  fee(v) {
    const list = arr(v).map((g, i) => {
      const title = str(g && g.title);
      if (!title) fail(`料金表 ${i + 1}番目: 見出しを入れてください`);
      const rows = arr(g.rows).map(r => ({ label: str(r && r.label), price: str(r && r.price), note: str(r && r.note) }))
        .filter(r => r.label || r.price || r.note);
      rows.forEach(r => { if (!r.label || !r.price) fail(`料金表「${title}」: 項目と金額は両方入れてください (${r.label || r.price || r.note})`); });
      if (!rows.length) fail(`料金表「${title}」に項目がありません`);
      return { title, lead: str(g.lead), rows };
    });
    if (!list.length) fail("料金表が空です");
    write("fee.js", header("月謝・入会金（料金表）", [
      "・見出しごとに { title, lead, rows }",
      "    lead … 見出しの下の一言　rows … { label: 項目, price: 金額, note: 補足 }",
    ]) + `const FEE = [\n${list.map(g => `  {
    title: ${q(g.title)},
    lead: ${q(g.lead)},
    rows: [
${g.rows.map(r => `      { label: ${q(r.label)}, price: ${q(r.price)}, note: ${q(r.note)} },`).join("\n")}
    ],
  },`).join("\n")}\n];\n`);
    out.push("料金表を保存しました。", "", ...list.flatMap(g => [`【${g.title}】${g.lead ? " " + g.lead : ""}`,
      ...g.rows.map(r => `  ${r.label}　${r.price}${r.note ? "　" + r.note : ""}`)]));
  },
};

try {
  if (!rid) fail("依頼IDがありません");
  const reqPath = path.join(INBOX, `${rid}.json`);
  if (!fs.existsSync(reqPath)) fail("依頼の内容が見つかりません。もう一度保存してください");
  const req = JSON.parse(fs.readFileSync(reqPath, "utf8"));
  const sec = SECTIONS[req.section];
  if (!sec) fail(`不明な項目です: ${req.section}`);
  if (req.base !== undefined && (req.base || null) !== blobSha(sec.file))
    fail("ほかの人が先に更新していました。管理画面を読み込み直してから、もう一度保存してください");
  handlers[req.section](req.value);
  cleanInbox();
  if (out.removed) out.push("", `使われなくなった写真 ${out.removed} 枚を削除しました。`);
  fs.writeFileSync(RESULT, out.join("\n") + "\n");
  console.log(out.join("\n"));
} catch (e) {
  fs.writeFileSync(RESULT, `更新できませんでした。\n\n${e.message}\n`);
  console.error("エラー: " + e.message);
  process.exit(1);
}
