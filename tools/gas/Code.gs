/**
 * えどぼり書道教室 管理画面 (Google Apps Script ウェブアプリ)
 *
 * スマホで開いて、お知らせ・トピックス・開講日・生徒の作品・料金表を編集する。
 * 保存すると、編集後の内容と写真を GitHub の inbox/ に 1 つの commit で送り、
 * GitHub Actions (site-update) が反映する。画面は Actions の実行結果を読んで表示する。
 * 設計: docs/adr/0002-admin-page.md
 *
 * ウェブアプリの設定 (appsscript.json): 「自分 (デプロイした人)」として実行、全員がアクセス可 (Google ログイン不要)。
 * 画面を開いたら合言葉 (ADMIN_PASSWORD) を入れて入室する。入室すると 6 時間有効な入室証 (トークン) を発行し、
 * 以後の操作はすべてトークンを確認してから行う。合言葉を 10 回間違えると 15 分入れなくなる。
 *
 * 設定 (スクリプトプロパティ)。GITHUB_TOKEN と ADMIN_PASSWORD は、管理画面を初めて開いたときの
 * 「初期設定」画面で入れる (エディタで入れてもよい)。GITHUB_REPO と SITE_URL は下の DEFAULTS が使われる。
 *   GITHUB_TOKEN    fine-grained トークン。対象リポジトリのみ。Contents: Read and write / Actions: Read-only
 *   ADMIN_PASSWORD  管理画面の合言葉 (変えると、入室中の人も次の操作から入り直しになる)
 *   GITHUB_REPO     (省略可) 例: NorikoOno/senju-hp-sample
 *   SITE_URL        (省略可) 例: https://norikoono.github.io/senju-hp-sample/
 */
const DEFAULTS = {
  GITHUB_REPO: 'NorikoOno/senju-hp-sample',
  SITE_URL: 'https://norikoono.github.io/senju-hp-sample/',
};

const PROPS = PropertiesService.getScriptProperties();
const prop = k => PROPS.getProperty(k) || DEFAULTS[k] || '';
const CACHE = CacheService.getScriptCache();
const SESSION_SECONDS = 6 * 3600;
const FILES = {
  news:     ['news.js', 'NEWS', []],
  topics:   ['topics.js', 'TOPICS', []],
  calendar: ['calendar.js', 'CALENDAR', {}],
  works:    ['works.js', 'WORKS', []],
  fee:      ['fee.js', 'FEE', []],
};

// =====================================================================
//  画面
// =====================================================================
function doGet() {
  return HtmlService.createHtmlOutputFromFile('admin')
    .setTitle('えどぼり書道教室 管理画面')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// =====================================================================
//  入室 (合言葉)
// =====================================================================
function pwKey_() {
  // 合言葉を変えたら古い入室証は使えなくなるよう、合言葉のハッシュをキーに混ぜる
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, prop('ADMIN_PASSWORD'), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(d).slice(0, 12);
}
function sameText_(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// =====================================================================
//  初期設定 (管理画面から)
// =====================================================================
function needsSetup_() { return !PROPS.getProperty('ADMIN_PASSWORD') || !PROPS.getProperty('GITHUB_TOKEN'); }

/** 画面を開いたときに、初期設定が必要かどうかを返す */
function setupState() { return { needsSetup: needsSetup_() }; }

/** GitHub トークンが使えるか確かめる (使えなければ理由を投げる) */
function checkToken_(token) {
  const get = path => UrlFetchApp.fetch(`https://api.github.com/repos/${prop('GITHUB_REPO')}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    muteHttpExceptions: true,
  });
  const r = get('');
  if (r.getResponseCode() === 401) throw new Error('トークンが正しくありません。貼り付けた値をもう一度確認してください');
  if (r.getResponseCode() === 404) throw new Error(`このトークンでは ${prop('GITHUB_REPO')} が見えません。対象リポジトリに senju-hp-sample を選んでください`);
  if (r.getResponseCode() >= 300) throw new Error(`GitHub に接続できませんでした (${r.getResponseCode()})`);
  const repo = JSON.parse(r.getContentText());
  if (!repo.permissions || !repo.permissions.push) throw new Error('このトークンには書き込み権限がありません。Contents を「Read and write」にしてください');
  if (get('/actions/runs?per_page=1').getResponseCode() >= 300) throw new Error('このトークンでは反映状況が見えません。Actions を「Read-only」にしてください');
}

/** 初期設定: まだ設定されていないときだけ使える。トークンを確かめてから保存し、そのまま入室する */
function initialSetup(githubToken, password, name) {
  if (!needsSetup_()) throw new Error('初期設定はもう済んでいます。画面を読み込み直してください');
  githubToken = String(githubToken || '').trim();
  password = String(password || '').trim();
  if (!githubToken) throw new Error('GitHub のトークンを貼り付けてください');
  if (password.length < 8) throw new Error('合言葉は 8 文字以上にしてください');
  checkToken_(githubToken);
  PROPS.setProperties({ GITHUB_TOKEN: githubToken, ADMIN_PASSWORD: password });
  return login(password, name);
}

/** 入室中の人が GitHub トークンを貼り替える (期限切れのとき) */
function updateToken(token, githubToken) {
  auth_(token, true);
  githubToken = String(githubToken || '').trim();
  checkToken_(githubToken);
  PROPS.setProperty('GITHUB_TOKEN', githubToken);
  return true;
}

/** 合言葉を変える。今の合言葉の確認が必要。変えた人はそのまま入室を続けられ、他の人は入り直しになる */
function changePassword(token, current, next, name) {
  auth_(token, true);
  if (!sameText_(String(current || '').trim(), prop('ADMIN_PASSWORD').trim())) throw new Error('今の合言葉が違います');
  next = String(next || '').trim();
  if (next.length < 8) throw new Error('新しい合言葉は 8 文字以上にしてください');
  PROPS.setProperty('ADMIN_PASSWORD', next);
  return login(next, name);
}

/** 合言葉を確かめて入室証を返す */
function login(password, name) {
  if (!prop('ADMIN_PASSWORD')) throw new Error('合言葉がまだ設定されていません。管理者に連絡してください');
  const fails = Number(CACHE.get('login-fails') || 0);
  if (fails >= 10) throw new Error('合言葉の間違いが続いたため、15分ほど入れません。少し待ってからもう一度どうぞ');
  if (!sameText_(String(password || '').trim(), prop('ADMIN_PASSWORD').trim())) {
    CACHE.put('login-fails', String(fails + 1), 900);
    Utilities.sleep(800);
    throw new Error('合言葉が違います');
  }
  CACHE.remove('login-fails');
  const token = Utilities.getUuid() + Utilities.getUuid();
  const who = String(name || '').trim().slice(0, 20) || '管理画面';
  CACHE.put(`s:${pwKey_()}:${token}`, who, SESSION_SECONDS);
  return { token, name: who };
}

function logout(token) { CACHE.remove(`s:${pwKey_()}:${token}`); }

/** 入室証を確かめ、入室時の名前を返す */
function auth_(token, skipGithubCheck) {
  if (!prop('ADMIN_PASSWORD')) throw new Error('LOGIN_REQUIRED');
  const who = token && CACHE.get(`s:${pwKey_()}:${token}`);
  if (!who) throw new Error('LOGIN_REQUIRED');
  if (!skipGithubCheck && !prop('GITHUB_TOKEN')) throw new Error('GitHub のトークンが設定されていません');
  CACHE.put(`s:${pwKey_()}:${token}`, who, SESSION_SECONDS);   // 使うたびに延長
  return who;
}


// =====================================================================
//  画面から呼ばれる関数 (google.script.run)
// =====================================================================

/** 今のサイトの内容を読む。base は保存時の衝突チェックに使う */
function loadAll(token) {
  const user = auth_(token);
  const data = {}, base = {};
  for (const [key, [file, name, empty]] of Object.entries(FILES)) {
    const r = ghRaw_('GET', `/contents/${file}?ref=main`);
    if (r.code === 404) { data[key] = empty; base[key] = null; continue; }
    if (r.code >= 300) throw new Error(`GitHub から ${file} を読めませんでした (${r.code})`);
    const j = JSON.parse(r.text);
    const src = Utilities.newBlob(Utilities.base64Decode(j.content.replace(/\n/g, ''))).getDataAsString('UTF-8');
    data[key] = new Function(`${src}\n;return ${name};`)();
    base[key] = j.sha;
  }
  // 写真のプレビューは GitHub から直接読む (公開サイトの更新を待たずに表示できる)
  return { user, site: prop('SITE_URL'), raw: `https://raw.githubusercontent.com/${prop('GITHUB_REPO')}/main/`, data, base };
}

/** 写真 1 枚を GitHub に送る (まだ commit しない)。戻り値は blob の sha */
function uploadPhoto(token, base64) {
  auth_(token);
  if (!base64 || base64.length > 20 * 1024 * 1024) throw new Error('写真が大きすぎます');
  return gh_('POST', '/git/blobs', { content: base64, encoding: 'base64' }).sha;
}

/** 1 つの項目を保存する。photos は [{ name, ext, sha }]。戻り値は依頼 ID */
function save(token, section, value, base, photos) {
  const user = auth_(token);
  if (!FILES[section]) throw new Error('不明な項目です');
  const rid = newId_();
  const entries = [{
    path: `inbox/${rid}.json`, mode: '100644', type: 'blob',
    content: JSON.stringify({ section, value, base, user }, null, 1),
  }];
  (photos || []).forEach(p => {
    if (!/^[A-Za-z0-9_]+$/.test(p.name) || !/^[a-z0-9]{2,5}$/.test(p.ext) || !/^[0-9a-f]{40}$/.test(p.sha)) throw new Error('写真の情報が正しくありません');
    entries.push({ path: `inbox/${rid}-${p.name}.${p.ext}`, mode: '100644', type: 'blob', sha: p.sha });
  });
  commitToMain_(`request: ${section} (#${rid})`, entries);
  dispatch_('set', rid, user);
  return rid;
}

/** 直前の更新を取り消す。戻り値は依頼 ID */
function revert(token) {
  const user = auth_(token);
  const rid = newId_();
  dispatch_('revert', rid, user);
  return rid;
}

/** 依頼の進み具合。state: waiting | running | done | nochange | failed | cancelled */
function status(token, rid) {
  auth_(token);
  const runs = gh_('GET', '/actions/runs?event=repository_dispatch&per_page=30').workflow_runs || [];
  const run = runs.find(r => (r.display_title || '').indexOf(`#${rid}`) >= 0);
  if (!run) return { state: 'waiting' };
  if (run.status !== 'completed') return { state: 'running', url: run.html_url };
  const lines = [];
  let st = '';
  try {
    const job = (gh_('GET', `/actions/runs/${run.id}/jobs`).jobs || [])[0];
    if (job) {
      const r = ghRaw_('GET', `/actions/jobs/${job.id}/logs`, null, { followRedirects: false });
      const loc = r.headers.Location || r.headers.location;
      const log = loc ? UrlFetchApp.fetch(loc, { muteHttpExceptions: true }).getContentText() : r.text;
      log.split('\n').forEach(l => {
        const m = l.match(/^\S*Z (RESULT(?:_STATUS)?)>> ?(.*)$/);
        if (!m) return;
        if (m[1] === 'RESULT_STATUS') st = m[2].trim(); else lines.push(m[2]);
      });
    }
  } catch (e) { console.warn(e); }
  const state = run.conclusion === 'success' ? (st === 'nochange' ? 'nochange' : 'done')
    : run.conclusion === 'cancelled' ? 'cancelled' : 'failed';
  return { state, message: lines.join('\n').trim(), url: run.html_url };
}

/** 更新履歴 (管理画面からの更新と取り消し) */
function history(token) {
  auth_(token);
  const commits = gh_('GET', '/commits?sha=main&per_page=50') || [];
  return commits.map(c => {
    const msg = c.commit.message || '';
    const subject = msg.split('\n')[0];
    if (!/^(site-update|form-update):|^Revert: /.test(subject)) return null;
    const by = (msg.match(/^by (.+?)(?: \(#[^)]*\))?$/m) || [])[1] || '';
    return {
      date: Utilities.formatDate(new Date(c.commit.author.date), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
      title: subject.replace(/^(site-update|form-update): /, '').replace(/^Revert: /, '取り消し: '),
      detail: msg.split('\n').slice(1).filter(l => l && !/^by /.test(l) && !/^This reverts commit/.test(l)).join('\n').trim(),
      by,
    };
  }).filter(Boolean).slice(0, 20);
}

// =====================================================================
//  GitHub
// =====================================================================
function newId_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 6);
}

function dispatch_(kind, rid, user) {
  gh_('POST', '/dispatches', { event_type: 'site-update', client_payload: { kind, response_id: rid, email: user } });  // email 欄には入室時の名前が入る
}

/** entries を main に 1 commit で追加する (先に誰かが push していたら最大 3 回やり直す) */
function commitToMain_(message, entries) {
  for (let i = 0; i < 3; i++) {
    const head = gh_('GET', '/git/ref/heads/main').object.sha;
    const baseTree = gh_('GET', `/git/commits/${head}`).tree.sha;
    const tree = gh_('POST', '/git/trees', { base_tree: baseTree, tree: entries }).sha;
    const commit = gh_('POST', '/git/commits', { message, tree, parents: [head] }).sha;
    const r = ghRaw_('PATCH', '/git/refs/heads/main', { sha: commit, force: false });
    if (r.code < 300) return commit;
    if (r.code !== 422) throw new Error(`GitHub への保存に失敗しました (${r.code})`);
    Utilities.sleep(1500);
  }
  throw new Error('混み合っていて保存できませんでした。少し待ってもう一度保存してください');
}

function ghRaw_(method, path, body, opts) {
  const res = UrlFetchApp.fetch(`https://api.github.com/repos/${prop('GITHUB_REPO')}${path}`, Object.assign({
    method,
    headers: {
      Authorization: `Bearer ${prop('GITHUB_TOKEN')}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    contentType: 'application/json',
    payload: body ? JSON.stringify(body) : undefined,
    muteHttpExceptions: true,
  }, opts || {}));
  return { code: res.getResponseCode(), text: res.getContentText(), headers: res.getAllHeaders() };
}

function gh_(method, path, body) {
  const r = ghRaw_(method, path, body);
  if (r.code === 401) throw new Error('GitHub のトークンが無効です (期限切れの可能性)。「履歴」タブの一番下から貼り替えてください');
  if (r.code >= 300) throw new Error(`GitHub API エラー (${method} ${path.split('?')[0]}): ${r.code} ${r.text.slice(0, 200)}`);
  return r.text ? JSON.parse(r.text) : {};
}

// =====================================================================
//  設定の確認 (エディタから実行)
// =====================================================================
function checkSetup() {
  const missing = ['GITHUB_TOKEN', 'ADMIN_PASSWORD'].filter(k => !prop(k));
  if (missing.length) throw new Error(`スクリプトプロパティが足りません: ${missing.join(', ')}`);
  const repo = gh_('GET', '');
  console.log(`リポジトリ: ${repo.full_name} / 書き込み権限: ${repo.permissions && repo.permissions.push ? 'あり' : 'なし'}`);
  gh_('GET', '/actions/runs?per_page=1');
  console.log('Actions の読み取り: OK');
  if (prop('ADMIN_PASSWORD').length < 8) console.warn('合言葉が短めです。8文字以上をおすすめします');
  console.log('設定は問題ありません。');
}
