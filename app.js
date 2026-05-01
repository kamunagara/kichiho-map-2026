let map;
let homeMarker = null;
let picking = false;
let overlays = [];

const DAY_INNER_KM = 0.75;
const DAY_OUTER_KM = 4;

const MONTH_INNER_KM = 4;
const MONTH_OUTER_KM = 40;

const YEAR_INNER_KM = 40;
const YEAR_OUTER_KM = 120;

const MAX_OUTER_KM = 120; // 境界線・恵方線を伸ばす最大距離（年盤まで想定）

// 線スタイル（境界線）
const BORDER_COLOR = "#0b2a6f";   // 紺色
const BORDER_OPACITY = 0.55;
const BORDER_WEIGHT = 2;

// 恵方線（線で表示）
const EHO_COLOR = "#d4af37";      // ゴールド
const EHO_OPACITY = 0.9;
const EHO_WEIGHT = 4;

// 仮：偏角（本番は地点＋日付で計算/取得）
const DECLINATION_DEG = -7;   // ← まずこれで見た目が「磁北」に近づくはず

// ===== 夢叶カレンダーの月盤データを読む（index.htmlの honmeiData から）=====
(function loadMonthBlocks(){
  const el = document.getElementById("honmeiData");
  if(!el) {
    console.warn("honmeiData が見つかりません（index.htmlに貼れているか確認）");
    window.MONTH_BLOCKS = [];
    return;
  }
  try{
    const data = JSON.parse(el.textContent);
    window.MONTH_BLOCKS = Array.isArray(data.monthBlocks) ? data.monthBlocks : [];
    console.log("MONTH_BLOCKS loaded:", window.MONTH_BLOCKS.length);
  }catch(e){
    console.error("honmeiData JSON parse error:", e);
    window.MONTH_BLOCKS = [];
  }
})();


// ===== 年恵方（一般的：節分で切替）=====
function getEhoByYear(year){
  const last = year % 10;
  if (last === 4 || last === 9) return { label: "東北東", bearing: 85 };
  if (last === 0 || last === 5) return { label: "西南西", bearing: 265 };
  if (last === 6 || last === 1 || last === 8 || last === 3) return { label: "南南東", bearing: 175 };
  return { label: "北北西", bearing: 355 }; // last === 7 or 2
}

// 立春=2/4として扱う（節分2/3）
function getEhoForDate(dateObj){
  const y = dateObj.getFullYear();
  const risshun = new Date(y, 1, 4); // 2/4
  const targetYear = (dateObj < risshun) ? (y - 1) : y;
  return getEhoByYear(targetYear);
}

// 30/60 方位セクタ（磁北基準）
const DIR_SECTORS = [
  { name: "北",   start: 345, end:  15 },
  { name: "北東", start:  15, end:  75 },
  { name: "東",   start:  75, end: 105 },
  { name: "南東", start: 105, end: 165 },
  { name: "南",   start: 165, end: 195 },
  { name: "南西", start: 195, end: 255 },
  { name: "西",   start: 255, end: 285 },
  { name: "北西", start: 285, end: 345 },
];

function pad2(n){ return String(n).padStart(2,"0"); }
function iso(d){ return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`; }
function jp(d){ return `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日`; }

let currentDate = new Date();

// ===== マスター版：本命星はセレクトで切替 =====
let currentHonmei = 1; // 初期値（セレクトで変更される）

const STAR_NAME_MAP = {
  1:"一白水星",2:"二黒土星",3:"三碧木星",4:"四緑木星",5:"五黄土星",
  6:"六白金星",7:"七赤金星",8:"八白土星",9:"九紫火星"
};

function getHome(){
  const lat = Number(localStorage.getItem("homeLat"));
  const lng = Number(localStorage.getItem("homeLng"));
  if(!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {lat, lng};
}
function setHome(lat,lng){
  localStorage.setItem("homeLat", String(lat));
  localStorage.setItem("homeLng", String(lng));
  updateHomeLabel();
}
function clearHome(){
  localStorage.removeItem("homeLat");
  localStorage.removeItem("homeLng");
  updateHomeLabel();
}
function updateHomeLabel(){
  const el = document.getElementById("homeLabel");
  const h = getHome();
  el.textContent = h ? `${h.lat.toFixed(5)}, ${h.lng.toFixed(5)}` : "未設定";
}

function destinationPoint(lat, lng, bearingDeg, distanceKm) {
  const R = 6371.0088;
  const brng = (bearingDeg * Math.PI) / 180;
  const dByR = distanceKm / R;

  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lng * Math.PI) / 180;

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);

  const sinD = Math.sin(dByR);
  const cosD = Math.cos(dByR);

  const lat2 = Math.asin(sinLat1 * cosD + cosLat1 * sinD * Math.cos(brng));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * sinD * cosLat1,
      cosD - sinLat1 * Math.sin(lat2)
    );

  return {
    lat: (lat2 * 180) / Math.PI,
    lng: ((lon2 * 180) / Math.PI + 540) % 360 - 180,
  };
}

function buildSectorRingPolygon(center, startDeg, endDeg, innerKm, outerKm, declinationDeg = 0, stepDeg = 2) {
  const lat = center.lat();
  const lng = center.lng();
  const normalize = (a) => (a % 360 + 360) % 360;

  let s = normalize(startDeg);
  let e = normalize(endDeg);
  let span = e - s;
  if (span <= 0) span += 360;

  const outer = [];
  for (let a = 0; a <= span; a += stepDeg) {
    const bearing = normalize(s + a + declinationDeg);
    outer.push(destinationPoint(lat, lng, bearing, outerKm));
  }

  const inner = [];
  for (let a = span; a >= 0; a -= stepDeg) {
    const bearing = normalize(s + a + declinationDeg);
    inner.push(destinationPoint(lat, lng, bearing, innerKm));
  }

  return [...outer, ...inner];
}

/* =========================================================
   夢叶カレンダー由来：日盤 吉方位/凶方位（地図アプリ用移植）
   - 日盤：makeNichiban
   - 吉方位：getGoodDirsFromNichiban
   - 凶方位（種類つき）：buildBadTypeMap
   - 日破：十二支ベース
========================================================= */

// 方位キー→日本語（地図表示はこの日本語を使う）
const DIR_LABEL_JP = {N:"北",NE:"北東",E:"東",SE:"南東",S:"南",SW:"南西",W:"西",NW:"北西",C:"中央"};

// 本命星ごとの吉数字（日盤：夢叶手帳ルール）
const GOOD_NUMS_BY_HONMEI = {
  1: [3,4,6,7],
  2: [6,7,8,9],
  3: [1,4,9],
  4: [1,3,9],
  5: [2,6,7,8,9],
  6: [1,2,7,8],
  7: [1,2,6,8],
  8: [2,6,7,9],
  9: [2,3,4,8],
};

// 反対方位
function oppositeDir(dir){
  const opp = { N:"S", NE:"SW", E:"W", SE:"NW", S:"N", SW:"NE", W:"E", NW:"SE", C:"C" };
  return opp[dir] ?? null;
}

// board(方位→星) から、指定の星がいる方位キーを返す
function findDirOfStar(board, star){
  if(!board) return null;
  for(const dir of Object.keys(board)){
    if(Number(board[dir]) === Number(star)) return dir;
  }
  return null;
}

/* ===== 日破（十二支ベース）===== */
const BRANCHES = ["子","丑","寅","卯","辰","巳","午","未","申","酉","戌","亥"];
const BRANCH_TO_DIR = {
  "子":"N",
  "丑":"NE","寅":"NE",
  "卯":"E",
  "辰":"SE","巳":"SE",
  "午":"S",
  "未":"SW","申":"SW",
  "酉":"W",
  "戌":"NW","亥":"NW"
};

// 基準：2026-01-01 は「亥」（夢叶カレンダーと同じ）
const BASE_BRANCH_DATE = new Date(2026,0,1);
const BASE_BRANCH = "亥";

function daysBetweenUTC(a,b){
  const au = Date.UTC(a.getFullYear(),a.getMonth(),a.getDate());
  const bu = Date.UTC(b.getFullYear(),b.getMonth(),b.getDate());
  return Math.floor((bu-au)/(24*60*60*1000));
}

function getBranchByDate(dateObj){
  const baseIndex = BRANCHES.indexOf(BASE_BRANCH);
  const diff = daysBetweenUTC(BASE_BRANCH_DATE, dateObj);
  const idx = (baseIndex + diff) % 12;
  return BRANCHES[(idx+12)%12];
}

// 日破の「方位キー(N/NE/...)」を返す
function getNichihaDirByDate(dateObj){
  const br = getBranchByDate(dateObj);
  const brDir = BRANCH_TO_DIR[br];
  return brDir ? oppositeDir(brDir) : null;
}

/* ===== 日盤計算（2026年専用：夢叶カレンダーと同じ）===== */
function diffDays(a, b) {
  const ms = 24 * 60 * 60 * 1000;
  const aa = new Date(a); aa.setHours(0,0,0,0);
  const bb = new Date(b); bb.setHours(0,0,0,0);
  return Math.round((bb - aa) / ms);
}
function mod9(n){
  return ((n - 1) % 9 + 9) % 9 + 1;
}


// ===== 日盤：年ごとの切替日テーブル（年単位販売向け）=====
const NICHIBAN_PARAMS = {
  2026: {
    yinStart:   "2026-06-19", // 陰遁開始
    yangStart:  "2026-12-16", // 陽遁開始
    yangAnchor: "2026-06-18", // 2026用の基準
    yinLast:    "2026-12-15"  // 陰遁最終日（特例）
  },
  // 2027年以降を売る時はここに追加
  // 2027: { yinStart:"2027-..-..", yangStart:"2027-..-..", yangAnchor:"2027-..-..", yinLast:"2027-..-.." },
};

function parseISODate(s){
  const [y,m,d] = String(s).split("-").map(Number);
  return new Date(y, m-1, d);
}

// 中宮（切替2日同値対応）：年パラメータで計算
function centerStarByYear(date){
  const d = new Date(date); d.setHours(0,0,0,0);
  const y = d.getFullYear();

  const p = NICHIBAN_PARAMS[y];
  if(!p){
    console.warn("NICHIBAN_PARAMS 未登録の年です:", y);
    return null; // 未登録年は日盤を出さない
  }

  const yinStart   = parseISODate(p.yinStart);
  const yangStart  = parseISODate(p.yangStart);
  const yangAnchor = parseISODate(p.yangAnchor);
  const yinLast    = parseISODate(p.yinLast);

  if (d >= yangStart) {
    return mod9(1 + diffDays(yangStart, d));
  }
  if (d >= yinStart) {
    if (+d === +yinLast) return 1;
    return mod9(9 - diffDays(yinStart, d));
  }
  return mod9(9 - diffDays(d, yangAnchor));
}

// 飛泊順（固定）：中→NW→W→NE→S→N→SW→E→SE
const ORDER_NICHI = ["C","NW","W","NE","S","N","SW","E","SE"];

function makeNichiban(date){
  const d = new Date(date); d.setHours(0,0,0,0);
  const center = centerStarByYear(d);
  if(center == null) return null;

  const b = { C: center };
  for (let i=1; i<ORDER_NICHI.length; i++){
    b[ORDER_NICHI[i]] = mod9(b[ORDER_NICHI[i-1]] + 1);
  }
  return {
    NW:b.NW, N:b.N, NE:b.NE,
    W:b.W,  C:b.C, E:b.E,
    SW:b.SW, S:b.S, SE:b.SE
  };
}

/* ===== 凶方位：種類つきマップ（五黄殺/暗剣殺/本命殺/本命的殺/日破）===== */
function buildBadTypeMap(board, honmei, haDir, haLabel){
  const map = Object.create(null);

  const add = (dir, type) => {
    if(!dir || dir==="C") return;
    if(!map[dir]) map[dir] = [];
    if(!map[dir].includes(type)) map[dir].push(type);
  };

  const gohDir = findDirOfStar(board, 5);
  add(gohDir, "五黄殺");
  add(oppositeDir(gohDir), "暗剣殺");

  const honDir = findDirOfStar(board, Number(honmei));
  add(honDir, "本命殺");
  add(oppositeDir(honDir), "本命的殺");

  if(haDir && haLabel){
    add(haDir, haLabel); // 日破
  }
  return map; // { dirKey: ["五黄殺","日破"] ... }
}

/* ===== 日盤(board) から吉方位を抽出（夢叶カレンダーと同じ）=====
   除外：①中宮(C) ②本命星の向かい側 ③暗剣殺(=5の向かい) ④日破
*/
function getGoodDirsFromNichiban(board, honmei, haDir){
  if(!board) return [];
  const goodNums = new Set(GOOD_NUMS_BY_HONMEI[honmei] || []);
  const DIRS_8 = ["N","NE","E","SE","S","SW","W","NW"];

  const honmeiDir = findDirOfStar(board, honmei);
  const excludeOpp = (honmeiDir && honmeiDir !== "C") ? oppositeDir(honmeiDir) : null;

  const dir5 = findDirOfStar(board, 5);
  const ankenDir = (dir5 && dir5 !== "C") ? oppositeDir(dir5) : null;

  const out = [];
  for(const dir of DIRS_8){
    const num = Number(board[dir]);
    if(!goodNums.has(num)) continue;
    if(excludeOpp && dir === excludeOpp) continue;
    if(ankenDir && dir === ankenDir) continue;
    if(haDir && dir === haDir) continue;
    out.push(dir);
  }
  return out;
}

/* ===== 地図アプリ用：日盤結果を返す（JP表記に変換）===== */
function getDayResultForMap(dateObj, honmei){
  const board = makeNichiban(dateObj);

  // 日破
  const haDir = getNichihaDirByDate(dateObj);

  // 吉方位（日）方位キー → 日本語
  const goodDirKeys = getGoodDirsFromNichiban(board, Number(honmei), haDir);
  const goodDirsJP = goodDirKeys.map(d => DIR_LABEL_JP[d]).filter(Boolean);

  // 凶方位（日）種類つき
  const badTypeMap = buildBadTypeMap(board, Number(honmei), haDir, "日破");

  // “全凶方位” をJPで返す
  const badDirKeys = Object.keys(badTypeMap);
  const badDirsJPAll = badDirKeys.map(d => DIR_LABEL_JP[d]).filter(Boolean);

  // 年恵方（節分＝立春で切替）
  const eho = getEhoForDate(dateObj);
  const ehoDirJP = eho.label;
  const ehoBearingMag = eho.bearing;

  return {
    board,
    goodDirsJP,
    badDirsJPAll,
    badTypeMap,
    ehoDirJP,        // ←カンマあり
    ehoBearingMag    // ←最後
  };
} // ←★この閉じカッコが必要

// ★ここに月盤データを入れる（次のステップで夢叶カレンダーから移植）
const MONTH_DATA = {}; 
// 例：MONTH_DATA["2026-02"][honmei] = { board:{N:..}, kichiDirsJP:["南東"], haDirJP:"北西" ... }

function getMonthKey(dateObj){
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth()+1).padStart(2,"0")}`;
}

function getMonthResultForMap(dateObj, honmei){
  const key = getMonthKey(dateObj);
  const m = MONTH_DATA[key]?.[honmei];

  // 年恵方
  const eho = getEhoForDate(dateObj);

  // まだデータが無い間は「空」で返して地図は崩れないようにする
  if(!m){
    return {
      goodDirsJP: [],
      badDirsJPAll: [],
      ehoDirJP: eho.label,
      ehoBearingMag: eho.bearing
    };
  }

  // 吉
  const goodDirsJP = m.kichiDirsJP || [];

  // 凶：五黄殺/暗剣殺/本命殺/本命的殺 は board から（※日盤と同じ buildBadTypeMap が使える）
  // 月破は m.haDirJP（日本語方位）で追加して all に混ぜる（簡易）
  const badTypeMap = buildBadTypeMap(m.board, Number(honmei), m.haDirKey, "月破");
  const badDirsJPAll = Array.from(new Set([
    ...Object.keys(badTypeMap).map(d => DIR_LABEL_JP[d]).filter(Boolean),
    ...(m.haDirJP ? [m.haDirJP] : [])
  ]));

  return {
    goodDirsJP,
    badDirsJPAll,
    ehoDirJP: eho.label,
    ehoBearingMag: eho.bearing
  };
}

// ===== 境界線を「画面の端まで」伸ばすための距離を作る =====
function farKmToEdge(){
  const b = map?.getBounds?.();
  if(!b) return 2000; // boundsがまだ取れないときの保険（2000km）

  const ne = b.getNorthEast();
  const sw = b.getSouthWest();

  // 画面の対角線距離(km)を計算して、その3倍くらいを線の長さにする
  const diagKm = haversineKm(sw.lat(), sw.lng(), ne.lat(), ne.lng());
  return Math.max(300, diagKm * 3); // 最低300km（近すぎると端まで届かないため）
}

function pointToEdge(centerLatLng, bearingTrueDeg){
  const distKm = farKmToEdge();
  return destinationPoint(centerLatLng.lat(), centerLatLng.lng(), bearingTrueDeg, distKm);
}

// ===== 距離・方位（自宅→地図中心）計算ユーティリティ =====
function toRad(deg){ return deg * Math.PI / 180; }
function toDeg(rad){ return rad * 180 / Math.PI; }

// ハーバサイン距離（km）
function haversineKm(lat1,lng1,lat2,lng2){
  const R = 6371.0088;
  const dLat = toRad(lat2-lat1);
  const dLng = toRad(lng2-lng1);
  const a =
    Math.sin(dLat/2)**2 +
    Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}

// 真北基準の方位角（度）0..360
function bearingTrueDeg(lat1,lng1,lat2,lng2){
  const φ1 = toRad(lat1), φ2 = toRad(lat2);
  const λ1 = toRad(lng1), λ2 = toRad(lng2);
  const y = Math.sin(λ2-λ1)*Math.cos(φ2);
  const x = Math.cos(φ1)*Math.sin(φ2) - Math.sin(φ1)*Math.cos(φ2)*Math.cos(λ2-λ1);
  const θ = Math.atan2(y,x);
  return (toDeg(θ)+360)%360;
}

// 30°/60°区切りで「方位名」を返す（磁北基準の角度を想定）
function dirName30_60(magDeg){
  const d = (magDeg+360)%360;
  if (d >= 345 || d < 15) return "北";
  if (d >= 15  && d < 75)  return "北東";
  if (d >= 75  && d < 105) return "東";
  if (d >= 105 && d < 165) return "南東";
  if (d >= 165 && d < 195) return "南";
  if (d >= 195 && d < 255) return "南西";
  if (d >= 255 && d < 285) return "西";
  return "北西";
}

// 表示用の距離文字列
function formatDistance(km){
  if (km < 1) return `${Math.round(km*1000)} m`;
  if (km < 10) return `${km.toFixed(2)} km`;
  return `${km.toFixed(1)} km`;
}

function updateCenterInfo(){
  const h = getHome();
  const el = document.getElementById("centerInfo");
  if(!el) return;

  if(!h){
    el.textContent = "自宅が未設定です";
    return;
  }

  const c = map.getCenter();
  const lat2 = c.lat();
  const lng2 = c.lng();

  const km = haversineKm(h.lat, h.lng, lat2, lng2);
  const trueB = bearingTrueDeg(h.lat, h.lng, lat2, lng2);

  // 磁北基準に変換：mag = true - declination
  const magB = (trueB - DECLINATION_DEG + 360) % 360;

  const dir = dirName30_60(magB);

  el.textContent =
    `自宅から：${formatDistance(km)} ｜ 方位：${dir}`;
}

// 地図操作が終わるたびに更新（重くならない）
//map.addListener("idle", updateCenterInfo);

// 初回も表示（initMap内で呼ぶのでここでは呼ばない）
//updateCenterInfo();
function clearOverlays(){
  overlays.forEach(o => o.setMap(null));
  overlays = [];
}

// ===== 月盤用：宮→方位キー（8方位）=====
const PALACE_TO_DIR = {
  "坎": "N",
  "艮": "NE",
  "震": "E",
  "巽": "SE",
  "離": "S",
  "坤": "SW",
  "兌": "W",
  "乾": "NW",
  "中": "C"
};

// YYYY-MM-DD 文字列
function pad2(n){ return String(n).padStart(2, "0"); }
function isoDate(d){
  return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
}

// monthBlocks から「この日が属する月運ブロック」を探す（range優先）

// ===== 2026年：節入り日（簡易テーブル）=====
const SETSUIRI_DAY_2026 = {
  1: 5,  2: 4,  3: 5,  4: 5,
  5: 5,  6: 6,  7: 7,  8: 7,
  9: 7, 10: 8, 11: 7, 12: 7
};

// 節入り基準で「月ブロックID（YYYY-MM）」を返す
function getSetsuiriMonthKey(dateObj){
  const y = dateObj.getFullYear();
  const m = dateObj.getMonth() + 1;
  const d = dateObj.getDate();

  const setsu = (y === 2026) ? (SETSUIRI_DAY_2026[m] ?? 5) : 5;

  let yy = y;
  let mm = m;

  // 節入り前なら前月扱い
  if(d < setsu){
    mm = m - 1;
    if(mm === 0){
      mm = 12;
      yy = y - 1;
    }
  }

  return `${yy}-${String(mm).padStart(2,"0")}`;
}

function findMonthBlockForDate(dateObj){
  const list = Array.isArray(window.MONTH_BLOCKS) ? window.MONTH_BLOCKS : [];
  const iso = isoDate(dateObj);

  // ① rangeがあるものはrangeで判定
  const byRange = list.find(b => {
    const s = b?.range?.start;
    const e = b?.range?.end;
    return s && e && s <= iso && iso <= e;
  });
  if(byRange) return byRange;

  // ② rangeが無い月は節入り日で判定
  const key = getSetsuiriMonthKey(dateObj);
  const hit = list.find(b => String(b.id) === key);
  if(hit) return hit;

  // ③ 最後の保険
  const id = `${dateObj.getFullYear()}-${pad2(dateObj.getMonth()+1)}`;
  return list.find(b => String(b.id) === id) || null;
}

// 夢叶カレンダー月盤grid → {N,NE,E,SE,S,SW,W,NW,C} へ変換
// grid順： [SE,S,SW, E,C,W, NE,N,NW]
function monthGridToBoardObj(grid){
  if(!Array.isArray(grid) || grid.length !== 9) return null;
  const g = grid.map(Number);
  return {
    SE: g[0],
    S:  g[1],
    SW: g[2],
    E:  g[3],
    C:  g[4],
    W:  g[5],
    NE: g[6],
    N:  g[7],
    NW: g[8],
  };
}

// ===== 月盤：吉方位キーを作る（夢叶の「月運で使っている吉方位」方式）=====
// ここでは日盤と同じGOOD_NUMS_BY_HONMEIを使い、
// 除外：本命星反対（本命的殺側）、五黄殺、暗剣殺、月破
function getGoodDirsFromGetsuban(board, honmei, haDir){
  if(!board) return [];
  const goodNums = new Set(GOOD_NUMS_BY_HONMEI[honmei] || []);
  const DIRS_8 = ["N","NE","E","SE","S","SW","W","NW"];

  const honDir = findDirOfStar(board, honmei);
  const excludeOpp = (honDir && honDir !== "C") ? oppositeDir(honDir) : null;

  const gohDir = findDirOfStar(board, 5);
  const ankenDir = (gohDir && gohDir !== "C") ? oppositeDir(gohDir) : null;

  const out = [];
  for(const dir of DIRS_8){
    const num = Number(board[dir]);
    if(!goodNums.has(num)) continue;
    if(excludeOpp && dir === excludeOpp) continue;
    if(gohDir && dir === gohDir) continue;
    if(ankenDir && dir === ankenDir) continue;
    if(haDir && dir === haDir) continue; // 月破
    out.push(dir);
  }
  return out;
}

// ===== 月盤の結果を返す（JP方位で返す）=====
function getMonthResultForMap(dateObj, honmei){
  const mb = findMonthBlockForDate(dateObj);

  // 恵方（年恵方）は今のロジックをそのまま
  const eho = getEhoForDate(dateObj);

  if(!mb || !mb.board || !mb.board.grid){
    return { goodDirsJP: [], badDirsJPAll: [], ehoDirJP: eho.label, ehoBearingMag: eho.bearing };
  }

  const board = monthGridToBoardObj(mb.board.grid);

  // 月破：haPalace（例：乾/坎など）→方位キー
  const haPal = mb?.board?.marks?.haPalace || null;
  const haDir = haPal ? (PALACE_TO_DIR[String(haPal).replace(/宮$/,"").trim()] || null) : null;

  // 吉（月）
  const goodDirKeys = getGoodDirsFromGetsuban(board, Number(honmei), haDir);
  const goodDirsJP = goodDirKeys.map(d => DIR_LABEL_JP[d]).filter(Boolean);

  // 凶（月）：五黄殺・暗剣殺・本命殺・本命的殺・月破
  const badTypeMap = buildBadTypeMap(board, Number(honmei), haDir, "月破");
  const badDirsJPAll = Object.keys(badTypeMap).map(d => DIR_LABEL_JP[d]).filter(Boolean);

  return {
    goodDirsJP,
    badDirsJPAll,
    ehoDirJP: eho.label,
    ehoBearingMag: eho.bearing
  };
}

// ===== 年盤：中心星（例：2026→1）=====
function yearCenterStar(year){
  const r = year % 9;
  const v = (11 - r) % 9;
  return v === 0 ? 9 : v;
}

// 飛泊順（中→NW→W→NE→S→N→SW→E→SE）※日盤と同じ並びでOK
const ORDER_FLY = ["C","NW","W","NE","S","N","SW","E","SE"];

// 中宮の星から年盤を作る（dirKey→星）
function makeNenbanByCenter(centerStar){
  const b = { C: Number(centerStar) };
  for(let i=1; i<ORDER_FLY.length; i++){
    const prev = b[ORDER_FLY[i-1]];
    const next = ((prev - 1 + 1) % 9) + 1; // +1して1..9循環
    b[ORDER_FLY[i]] = next;
  }
  // 返し方を board 形式にそろえる
  return {
    N:  b.N,  NE: b.NE, E:  b.E,
    SE: b.SE, S:  b.S,  SW: b.SW,
    W:  b.W,  NW: b.NW, C:  b.C
  };
}

// ===== 年の十二支（2026=午 を基準）=====
const YEAR_BASE = 2026;
const YEAR_BASE_BRANCH = "午";
const BRANCHES_12 = ["子","丑","寅","卯","辰","巳","午","未","申","酉","戌","亥"];

function getYearBranch(year){
  const baseIndex = BRANCHES_12.indexOf(YEAR_BASE_BRANCH);
  const diff = Number(year) - YEAR_BASE;
  const idx = (baseIndex + diff) % 12;
  return BRANCHES_12[(idx + 12) % 12];
}

// 歳破（年破）：太歳の反対（太歳=年支の方位）
function getSaihaDirByYear(year){
  const br = getYearBranch(year);
  const taisaiDir = BRANCH_TO_DIR?.[br] || null;   // 既に日破で使ってるBRANCH_TO_DIRを流用
  return taisaiDir ? oppositeDir(taisaiDir) : null;
}

// ===== 年盤：吉方位キーを作る（除外：本命反対／五黄殺／暗剣殺／歳破）=====
function getGoodDirsFromNenban(board, honmei, saihaDir){
  if(!board) return [];
  const goodNums = new Set(GOOD_NUMS_BY_HONMEI[honmei] || []);
  const DIRS_8 = ["N","NE","E","SE","S","SW","W","NW"];

  const honDir = findDirOfStar(board, honmei);
  const excludeOpp = (honDir && honDir !== "C") ? oppositeDir(honDir) : null;

  const gohDir = findDirOfStar(board, 5);
  const ankenDir = (gohDir && gohDir !== "C") ? oppositeDir(gohDir) : null;

  const out = [];
  for(const dir of DIRS_8){
    const num = Number(board[dir]);
    if(!goodNums.has(num)) continue;
    if(excludeOpp && dir === excludeOpp) continue;
    if(gohDir && dir === gohDir) continue;
    if(ankenDir && dir === ankenDir) continue;
    if(saihaDir && dir === saihaDir) continue;
    out.push(dir);
  }
  return out;
}

// ===== 年盤結果（JP方位で返す）=====
function getYearResultForMap(dateObj, honmei){
  const y = dateObj.getFullYear();
  const board = makeNenbanByCenter(yearCenterStar(y));
  const saihaDir = getSaihaDirByYear(y);

  const eho = getEhoForDate(dateObj); // 恵方は年恵方のまま

  const goodDirKeys = getGoodDirsFromNenban(board, Number(honmei), saihaDir);
  const goodDirsJP = goodDirKeys.map(d => DIR_LABEL_JP[d]).filter(Boolean);

  // 凶（年）：五黄殺・暗剣殺・本命殺・本命的殺・歳破
  const badTypeMap = buildBadTypeMap(board, Number(honmei), saihaDir, "歳破");
  const badDirsJPAll = Object.keys(badTypeMap).map(d => DIR_LABEL_JP[d]).filter(Boolean);

  return {
    board,
    goodDirsJP,
    badDirsJPAll,
    badTypeMap,
    ehoDirJP: eho.label,
    ehoBearingMag: eho.bearing
  };
}

// ===== 夢叶カレンダー風：3×3盤（HTML）描画 =====

// palace表示（NW N NE / W C E / SW S SE）
const PALACE_LABEL = {
  NW:"乾", N:"坎", NE:"艮",
  W:"兌",  C:"中", E:"震",
  SW:"坤", S:"離", SE:"巽"
};

const GRID_DIR_ORDER = ["NW","N","NE","W","C","E","SW","S","SE"];

function renderMiniBoard(elId, board, opts = {}){
  const el = document.getElementById(elId);
  if(!el || !board) return;

  const goodSet = new Set(opts.goodDirsKey || []);  // 例: ["N","SE"...]
  const markDir = opts.markDirKey || null;

  el.innerHTML = "";

  GRID_DIR_ORDER.forEach(dir=>{
    const cell = document.createElement("div");
    cell.className = "miniCell" + (dir==="C" ? " center" : "") + (goodSet.has(dir) ? " good" : "");

    const p = document.createElement("div");
    p.className = "miniPalace";
    p.textContent = PALACE_LABEL[dir] || dir;

    const n = document.createElement("div");
    n.className = "miniNum";
    n.textContent = String(board[dir]);

    cell.appendChild(p);
    cell.appendChild(n);

    if(markDir && markDir === dir){
      const m = document.createElement("div");
      m.className = "miniMark";
      cell.appendChild(m);
    }

    el.appendChild(cell);
  });
}

// ミニ盤更新（年/月/日）
function updateMiniBoards(){
 const honmei = currentHonmei || 1; 

  // 日盤 board
  const dayBoard = makeNichiban(currentDate);
  // 日盤の吉（キー）も出せるなら色付け
  const haDirDay = getNichihaDirByDate(currentDate);
  const dayGoodKeys = getGoodDirsFromNichiban(dayBoard, Number(honmei), haDirDay);
  renderMiniBoard("miniDay", dayBoard, { goodDirsKey: dayGoodKeys });

  // 月盤 board
  const mb = findMonthBlockForDate(currentDate);
  if(mb?.board?.grid){
    const monthBoard = monthGridToBoardObj(mb.board.grid);
    const haPal = mb?.board?.marks?.haPalace || null;
    const haDirKey = haPal ? (PALACE_TO_DIR[String(haPal).replace(/宮$/,"").trim()] || null) : null;

    // 月盤の吉キー
    const monthGoodKeys = getGoodDirsFromGetsuban(monthBoard, Number(honmei), haDirKey);
    renderMiniBoard("miniMonth", monthBoard, { goodDirsKey: monthGoodKeys, markDirKey: haDirKey });
  }

  // 年盤 board
  const y = getYearResultForMap(currentDate, honmei);
  if(y?.board){
    // 歳破のdirKey（badTypeMapから拾う）
    let saihaKey = null;
    if(y.badTypeMap){
      for(const k of Object.keys(y.badTypeMap)){
        if((y.badTypeMap[k]||[]).includes("歳破")) { saihaKey = k; break; }
      }
    }
    // 年盤の吉キー
    const yearGoodKeys = getGoodDirsFromNenban(y.board, Number(honmei), getSaihaDirByYear(currentDate.getFullYear()));
    renderMiniBoard("miniYear", y.board, { goodDirsKey: yearGoodKeys, markDirKey: saihaKey });
  }
}

// ===== 本物の盤の形に近いミニ盤（上が南）=====

// 画面上の位置 → boardの方位キー
const MINI_POS_TO_DIR = {
  t:  "S",   // 上 ＝ 離宮（南）
  b:  "N",   // 下 ＝ 坎宮（北）
  l:  "E",   // 左 ＝ 震宮（東）
  r:  "W",   // 右 ＝ 兌宮（西）
  tl: "SE",  // 左上 ＝ 巽宮（南東）
  tr: "SW",  // 右上 ＝ 坤宮（南西）
  bl: "NE",  // 左下 ＝ 艮宮（北東）
  br: "NW",  // 右下 ＝ 乾宮（北西）
  c:  "C"    // 中央 ＝ 中宮
};

function buildMiniKyuSVG(board){
  const v = (pos) => String(board[MINI_POS_TO_DIR[pos]] ?? "");

  return `
  <svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" preserveAspectRatio="xMidYMid meet">

    <!-- 上左（巽宮 / 画面左上） -->
    <polygon class="cellShape"
      points="16.4,47.8 47.8,16.4 60.8,47.8 47.8,60.8" />
    <text class="numText" x="43" y="39">${v("tl")}</text>

    <!-- 上（離宮 / 画面上） -->
    <polygon class="cellShape topBottom"
      points="47.8,16.4 92.2,16.4 79.2,47.8 60.8,47.8" />
    <text class="numText" x="70" y="31">${v("t")}</text>

    <!-- 上右（坤宮 / 画面右上） -->
    <polygon class="cellShape"
      points="92.2,16.4 123.6,47.8 92.2,60.8 79.2,47.8" />
    <text class="numText" x="97" y="39">${v("tr")}</text>

    <!-- 左（震宮 / 画面左） -->
    <polygon class="cellShape"
      points="16.4,47.8 47.8,60.8 47.8,79.2 16.4,92.2" />
    <text class="numText" x="31" y="70">${v("l")}</text>

    <!-- 中央（中宮） -->
    <polygon class="cellShape"
      points="60.8,47.8 79.2,47.8 92.2,60.8 92.2,79.2 79.2,92.2 60.8,92.2 47.8,79.2 47.8,60.8" />
    <text class="numText centerNum" x="70" y="70">${v("c")}</text>

    <!-- 右（兌宮 / 画面右） -->
    <polygon class="cellShape"
      points="92.2,60.8 123.6,47.8 123.6,92.2 92.2,79.2" />
    <text class="numText" x="109" y="70">${v("r")}</text>

    <!-- 下左（艮宮 / 画面左下） -->
    <polygon class="cellShape"
      points="16.4,92.2 47.8,79.2 60.8,92.2 47.8,123.6" />
    <text class="numText" x="43" y="101">${v("bl")}</text>

    <!-- 下（坎宮 / 画面下） -->
    <polygon class="cellShape topBottom"
      points="60.8,92.2 79.2,92.2 92.2,123.6 47.8,123.6" />
    <text class="numText" x="70" y="109">${v("b")}</text>

    <!-- 下右（乾宮 / 画面右下） -->
    <polygon class="cellShape"
      points="79.2,92.2 92.2,79.2 123.6,92.2 92.2,123.6" />
    <text class="numText" x="97" y="101">${v("br")}</text>

  </svg>
  `;
}

function renderMiniKyu(elId, board){
  const el = document.getElementById(elId);
  if(!el || !board) return;
  el.innerHTML = buildMiniKyuSVG(board);
}

// 下のミニ盤は「盤だけ」表示（吉凶色分けなし・赤点なし）
function updateMiniBoards(){
 const honmei = currentHonmei || 1;

  // 日盤
  const dayBoard = makeNichiban(currentDate);
  renderMiniKyu("miniDay", dayBoard);

  // 月盤
  const mb = findMonthBlockForDate(currentDate);
  if(mb?.board?.grid){
    const monthBoard = monthGridToBoardObj(mb.board.grid);
    renderMiniKyu("miniMonth", monthBoard);
  }

  // 年盤
  const y = getYearResultForMap(currentDate, honmei);
  if(y?.board){
    renderMiniKyu("miniYear", y.board);
  }
}

function drawDayOverlay(center){
  clearOverlays();

  // ★夢叶カレンダー互換：日盤の吉凶を計算して地図用に整形
  const honmei = currentHonmei || 1;
  const r = getDayResultForMap(currentDate, honmei);

  const dayResult = {
    goodDirs: r.goodDirsJP,
    badDirs:  { all: r.badDirsJPAll },
    ehoDir:   r.ehoDirJP
  };

  const showGood = document.getElementById("toggleGood").checked;
  const showBad  = document.getElementById("toggleBad").checked;
  const showEho  = document.getElementById("toggleEho").checked;

  // ===== 境界線（30°/60°）を中心→外側まで表示（紺で統一）=====
  const borderBearings = [15, 75, 105, 165, 195, 255, 285, 345];
  borderBearings.forEach((b) => {
    const trueB = (b + DECLINATION_DEG + 360) % 360; // 磁北→真北へ回転
    const p = pointToEdge(center, trueB);

    overlays.push(new google.maps.Polyline({
      map,
      path: [center.toJSON(), p],
      geodesic: true,
      clickable: false,
      strokeColor: BORDER_COLOR,
      strokeOpacity: BORDER_OPACITY,
      strokeWeight: BORDER_WEIGHT,
      zIndex: 8,
    }));
  });

// ===== 距離の境界円（750m / 4km）=====
const RING_COLOR = "#0b2a6f";   // 紺（境界線と統一）
const RING_OPACITY = 0.35;      // 少し薄め
const RING_WEIGHT = 2;

overlays.push(new google.maps.Circle({
  map,
  center: center.toJSON(),
  radius: DAY_INNER_KM * 1000, // 750m
  fillOpacity: 0,
  strokeColor: RING_COLOR,
  strokeOpacity: RING_OPACITY,
  strokeWeight: RING_WEIGHT,
  clickable: false,
  zIndex: 9,
}));

overlays.push(new google.maps.Circle({
  map,
  center: center.toJSON(),
  radius: DAY_OUTER_KM * 1000, // 4km
  fillOpacity: 0,
  strokeColor: RING_COLOR,
  strokeOpacity: RING_OPACITY,
  strokeWeight: RING_WEIGHT,
  clickable: false,
  zIndex: 9,
}));

  // 吉
  if(showGood){
    DIR_SECTORS.forEach((sec) => {
      if (!dayResult.goodDirs.includes(sec.name)) return;
      const path = buildSectorRingPolygon(center, sec.start, sec.end, DAY_INNER_KM, DAY_OUTER_KM, DECLINATION_DEG);
      overlays.push(new google.maps.Polygon({
        map,
        paths: path,
        clickable: false,
        fillColor: "#FFA500",
        fillOpacity: 0.22,
        strokeColor: "#FFA500",
        strokeOpacity: 0.6,
        strokeWeight: 1,
        zIndex: 10,
      }));
    });
  }

  // 凶（上書き）
  if(showBad){
    const badAll = new Set(dayResult.badDirs.all || []);
    DIR_SECTORS.forEach((sec) => {
      if (!badAll.has(sec.name)) return;
      const path = buildSectorRingPolygon(center, sec.start, sec.end, DAY_INNER_KM, DAY_OUTER_KM, DECLINATION_DEG);
      overlays.push(new google.maps.Polygon({
        map,
        paths: path,
        clickable: false,
        fillColor: "#6D28D9",
        fillOpacity: 0.32,
        strokeColor: "#6D28D9",
        strokeOpacity: 0.8,
        strokeWeight: 1,
        zIndex: 30,
      }));
    });
  }

  // ===== 恵方：塗りではなく「恵方線（恵方戦）」で表示 =====
if(showEho && r.ehoBearingMag != null){
  const trueB = (Number(r.ehoBearingMag) + DECLINATION_DEG + 360) % 360;
  const p = destinationPoint(center.lat(), center.lng(), trueB, MAX_OUTER_KM);

  overlays.push(new google.maps.Polyline({
    map,
    path: [center.toJSON(), p],
    clickable: false,
    strokeColor: EHO_COLOR,
    strokeOpacity: EHO_OPACITY,
    strokeWeight: EHO_WEIGHT,
    zIndex: 50,
  }));
}

// ===== 月盤（4km〜40km）を同時に重ねて表示 =====
const month = getMonthResultForMap(currentDate, honmei);

// 月盤の円（4km / 40km）
overlays.push(new google.maps.Circle({
  map, center: center.toJSON(),
  radius: MONTH_INNER_KM * 1000,
  fillOpacity: 0,
  strokeColor: RING_COLOR,
  strokeOpacity: 0.25,
  strokeWeight: 1,
  clickable: false, zIndex: 9,
}));
overlays.push(new google.maps.Circle({
  map, center: center.toJSON(),
  radius: MONTH_OUTER_KM * 1000,
  fillOpacity: 0,
  strokeColor: RING_COLOR,
  strokeOpacity: 0.25,
  strokeWeight: 1,
  clickable: false, zIndex: 9,
}));

// 月盤：吉（薄い緑、日盤より下のzIndex）
if(showGood){
  DIR_SECTORS.forEach((sec) => {
    if (!month.goodDirsJP.includes(sec.name)) return;
    const path = buildSectorRingPolygon(center, sec.start, sec.end, MONTH_INNER_KM, MONTH_OUTER_KM, DECLINATION_DEG);
    overlays.push(new google.maps.Polygon({
      map, paths: path, clickable: false,
      fillColor: "#FFA500",
      fillOpacity: 0.12,
      strokeColor: "#FFA500",
      strokeOpacity: 0.30,
      strokeWeight: 1,
      zIndex: 11,
    }));
  });
}

// 月盤：凶（紫、日盤凶より少し下でもOK）
if(showBad){
  const badAll = new Set(month.badDirsJPAll || []);
  DIR_SECTORS.forEach((sec) => {
    if (!badAll.has(sec.name)) return;
    const path = buildSectorRingPolygon(center, sec.start, sec.end, MONTH_INNER_KM, MONTH_OUTER_KM, DECLINATION_DEG);
    overlays.push(new google.maps.Polygon({
      map, paths: path, clickable: false,
      fillColor: "#6D28D9",
      fillOpacity: 0.18,
      strokeColor: "#6D28D9",
      strokeOpacity: 0.55,
      strokeWeight: 1,
      zIndex: 31,
    }));
  });
}

// ===== 年盤（40km〜120km）を同時に重ねて表示 =====
const year = getYearResultForMap(currentDate, honmei);

// 年盤の円（40km / 120km）
overlays.push(new google.maps.Circle({
  map, center: center.toJSON(),
  radius: YEAR_INNER_KM * 1000,
  fillOpacity: 0,
  strokeColor: RING_COLOR,
  strokeOpacity: 0.20,
  strokeWeight: 1,
  clickable: false, zIndex: 9,
}));
overlays.push(new google.maps.Circle({
  map, center: center.toJSON(),
  radius: YEAR_OUTER_KM * 1000,
  fillOpacity: 0,
  strokeColor: RING_COLOR,
  strokeOpacity: 0.20,
  strokeWeight: 1,
  clickable: false, zIndex: 9,
}));

// 年盤：吉（黄色・かなり薄め）
if(showGood){
  DIR_SECTORS.forEach((sec) => {
    if (!year.goodDirsJP.includes(sec.name)) return;
    const path = buildSectorRingPolygon(center, sec.start, sec.end, YEAR_INNER_KM, YEAR_OUTER_KM, DECLINATION_DEG);
    overlays.push(new google.maps.Polygon({
      map, paths: path, clickable: false,
      fillColor: "#FFA500",       // ←日盤と同じ黄色
      fillOpacity: 0.14,          // ←年盤は薄め推奨
      strokeColor: "#FFA500",
      strokeOpacity: 0.45,
      strokeWeight: 1,
      zIndex: 10,
    }));
  });
}

// 年盤：凶（紫・薄め）
if(showBad){
  const badAll = new Set(year.badDirsJPAll || []);
  DIR_SECTORS.forEach((sec) => {
    if (!badAll.has(sec.name)) return;
    const path = buildSectorRingPolygon(center, sec.start, sec.end, YEAR_INNER_KM, YEAR_OUTER_KM, DECLINATION_DEG);
    overlays.push(new google.maps.Polygon({
      map, paths: path, clickable: false,
      fillColor: "#6D28D9",
      fillOpacity: 0.14,
      strokeColor: "#6D28D9",
      strokeOpacity: 0.45,
      strokeWeight: 1,
      zIndex: 30,
    }));
  });
}

} // ←★drawDayOverlay を閉じる（これが必要！）

function drawMonthOverlay(center){
  clearOverlays();

  const honmei = currentHonmei || 1;
  const r = getMonthResultForMap(currentDate, honmei);

  const monthResult = {
    goodDirs: r.goodDirsJP,
    badDirs:  { all: r.badDirsJPAll },
    ehoDir:   r.ehoDirJP
  };

  const showGood = document.getElementById("toggleGood").checked;
  const showBad  = document.getElementById("toggleBad").checked;
  const showEho  = document.getElementById("toggleEho").checked;

  // 境界線（中心→最大外側）
  const borderBearings = [15, 75, 105, 165, 195, 255, 285, 345];
  borderBearings.forEach((b) => {
    const trueB = (b + DECLINATION_DEG + 360) % 360;
    const p = destinationPoint(center.lat(), center.lng(), trueB, MAX_OUTER_KM);
    overlays.push(new google.maps.Polyline({
      map,
      path: [center.toJSON(), p],
      clickable: false,
      strokeColor: BORDER_COLOR,
      strokeOpacity: BORDER_OPACITY,
      strokeWeight: BORDER_WEIGHT,
      zIndex: 8,
    }));
  });

  // 月盤リングの円（4km / 40km）
  overlays.push(new google.maps.Circle({
    map, center: center.toJSON(),
    radius: MONTH_INNER_KM * 1000,
    fillOpacity: 0,
    strokeColor: "#0b2a6f",
    strokeOpacity: 0.35,
    strokeWeight: 2,
    clickable: false, zIndex: 9,
  }));
  overlays.push(new google.maps.Circle({
    map, center: center.toJSON(),
    radius: MONTH_OUTER_KM * 1000,
    fillOpacity: 0,
    strokeColor: "#0b2a6f",
    strokeOpacity: 0.35,
    strokeWeight: 2,
    clickable: false, zIndex: 9,
  }));

  // 吉（月）
  if(showGood){
    DIR_SECTORS.forEach((sec) => {
      if (!monthResult.goodDirs.includes(sec.name)) return;
      const path = buildSectorRingPolygon(center, sec.start, sec.end, MONTH_INNER_KM, MONTH_OUTER_KM, DECLINATION_DEG);
      overlays.push(new google.maps.Polygon({
        map, paths: path, clickable: false,
        fillColor: "#FFA500",      // 月の吉：日の吉に合わせて黄色
        fillOpacity: 0.18,
        strokeColor: "#FFA500",
        strokeOpacity: 0.55,
        strokeWeight: 1,
        zIndex: 10,
      }));
    });
  }

  // 凶（月）上書き
  if(showBad){
    const badAll = new Set(monthResult.badDirs.all || []);
    DIR_SECTORS.forEach((sec) => {
      if (!badAll.has(sec.name)) return;
      const path = buildSectorRingPolygon(center, sec.start, sec.end, MONTH_INNER_KM, MONTH_OUTER_KM, DECLINATION_DEG);
      overlays.push(new google.maps.Polygon({
        map, paths: path, clickable: false,
        fillColor: "#6D28D9",    // 凶：紫（今のあなたの設定）
        fillOpacity: 0.28,
        strokeColor: "#6D28D9",
        strokeOpacity: 0.75,
        strokeWeight: 1,
        zIndex: 30,
      }));
    });
  }

  // 恵方線（年恵方）
  if(showEho && r.ehoBearingMag != null){
    const trueB = (Number(r.ehoBearingMag) + DECLINATION_DEG + 360) % 360;
    const p = destinationPoint(center.lat(), center.lng(), trueB, MAX_OUTER_KM);
    overlays.push(new google.maps.Polyline({
      map,
      path: [center.toJSON(), p],
      clickable: false,
      strokeColor: EHO_COLOR,
      strokeOpacity: EHO_OPACITY,
      strokeWeight: EHO_WEIGHT,
      zIndex: 50,
    }));
  }
}

const FIXED_YEAR = 2026; // ★販売年（2027版なら 2027 にする）

function daysInMonth(y, m1to12){
  return new Date(y, m1to12, 0).getDate(); // mは1-12
}

function initMonthDayPicker(){
  const yearEl  = document.getElementById("yearFixed");
  const monthEl = document.getElementById("monthSelect");
  const dayEl   = document.getElementById("daySelect");
  if(!yearEl || !monthEl || !dayEl) return;

  yearEl.textContent = `${FIXED_YEAR}年`;

  // month options
  monthEl.innerHTML = "";
  for(let m=1; m<=12; m++){
    const opt = document.createElement("option");
    opt.value = String(m);
    opt.textContent = `${m}月`;
    monthEl.appendChild(opt);
  }

  function refreshDays(){
    const m = Number(monthEl.value);
    const max = daysInMonth(FIXED_YEAR, m);

    const current = Number(dayEl.value) || 1;
    dayEl.innerHTML = "";
    for(let d=1; d<=max; d++){
      const opt = document.createElement("option");
      opt.value = String(d);
      opt.textContent = `${d}日`;
      dayEl.appendChild(opt);
    }
    dayEl.value = String(Math.min(current, max));
  }

  function applyToCurrentDate(){
    const m = Number(monthEl.value);
    const d = Number(dayEl.value);
    currentDate = new Date(FIXED_YEAR, m-1, d);
    updateDateUI();
    updateMiniBoards?.();
    const h2 = getHome();
    if(h2) drawDayOverlay(new google.maps.LatLng(h2.lat, h2.lng));
  }

  // 初期：現在のcurrentDateが固定年じゃない場合は固定年に寄せる
  const initM = currentDate?.getMonth ? (currentDate.getMonth()+1) : 1;
  const initD = currentDate?.getDate ? currentDate.getDate() : 1;
  monthEl.value = String(initM);
  refreshDays();
  dayEl.value = String(initD);

  // change handlers
  monthEl.onchange = () => { refreshDays(); applyToCurrentDate(); };
  dayEl.onchange   = () => { applyToCurrentDate(); };

  // 表示を固定年に合わせて更新
  applyToCurrentDate();
}

function updateDateUI(){
  const label = document.getElementById("dateLabel");
  if(label){
    const y = currentDate.getFullYear();
    const m = currentDate.getMonth() + 1;
    const d = currentDate.getDate();
    label.textContent = `${y}/${String(m).padStart(2,"0")}/${String(d).padStart(2,"0")}`;
  }

  // もしセレクトがあるなら追従（手動入力や他処理に備えて）
  const monthEl = document.getElementById("monthSelect");
  const dayEl = document.getElementById("daySelect");
  if(monthEl && dayEl){
    monthEl.value = String(currentDate.getMonth()+1);
    // 日数が足りない月に移動した場合を考慮
    const max = daysInMonth(currentDate.getFullYear(), currentDate.getMonth()+1);
    if(Number(dayEl.value) > max) dayEl.value = String(max);
    dayEl.value = String(currentDate.getDate());
  }
}

window.initMap = function initMap() {
  updateHomeLabel();
  updateDateUI();

  const h = getHome();
  const start = h ? h : { lat: 35.681236, lng: 139.767125 }; // 仮：東京駅

  map = new google.maps.Map(document.getElementById("map"), {
    center: start,
    zoom: 12,
    mapTypeControl: false,
    fullscreenControl: false,
    streetViewControl: false,
  });

// idle（パン/ズーム後）に、中心情報更新＋境界線を画面端まで再描画
map.addListener("idle", () => {
  updateCenterInfo();

  const h2 = getHome();
  if(h2) {
    // 境界線を「画面端まで」にしている場合は、boundsが確定した idle 後に描き直すのが◎
    drawDayOverlay(new google.maps.LatLng(h2.lat, h2.lng));
  }
});

// 初回も表示
updateCenterInfo();

if(h){
  placeHomeMarker(h);
  drawDayOverlay(new google.maps.LatLng(h.lat, h.lng));
}

// （この2つは initMap の中でOK。もっと綺麗にするならファイル上部に出してもOK）
let currentMarker = null;   // 現在地マーカー
let currentWatchId = null;  // watchPosition 用

// UIイベント：現在地表示（自宅は変えない）
document.getElementById("showCurrent").onclick = () => {
  // もう一度押したら現在地表示をOFF（トグル）
  if (currentWatchId != null) {
    navigator.geolocation.clearWatch(currentWatchId);
    currentWatchId = null;
    if (currentMarker) currentMarker.setMap(null);
    currentMarker = null;
    return;
  }

  currentWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;

      if (!currentMarker) {
        currentMarker = new google.maps.Marker({
          map,
          position: { lat, lng },
          title: "現在地",
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 7,
            fillColor: "#2563EB",
            fillOpacity: 1,
            strokeColor: "#FFFFFF",
            strokeWeight: 2,
          }
        });
      } else {
        currentMarker.setPosition({ lat, lng });
      }

       map.setCenter({ lat, lng }); 
    },
 
(err) => alert(`現在地エラー: ${err.code} ${err.message}`),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
  );
};

// UIイベント：現在地を「自宅に設定」（これは自宅を更新する）
document.getElementById("setHomeGps").onclick = () => {
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      setHome(lat, lng);
      placeHomeMarker({lat,lng});
      map.setCenter({lat,lng});
      drawDayOverlay(new google.maps.LatLng(lat,lng));
　alert("自宅を現在地に設定しました！"); // ←追加（任意）
    },
    () => alert("位置情報が取得できませんでした。設定で位置情報をONにしてください。"),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
};

const pickBtn = document.getElementById("pickHome");
if (pickBtn) {
  pickBtn.disabled = false;                 // 念のため
  pickBtn.style.pointerEvents = "auto";     // 念のため
  pickBtn.onclick = () => {
    picking = true;

    // alertが出ない環境でも分かるように、ボタン表示を一時変更
    const old = pickBtn.textContent;
    pickBtn.textContent = "地図をタップして自宅を選択中…";
    setTimeout(() => { pickBtn.textContent = old; }, 2500);

    alert("地図を1回タップすると、その場所を自宅として設定します。");
  };
} else {
  console.warn('index.html に id="pickHome" のボタンが見つかりません');
}

  map.addListener("click", (e) => {
    if(!picking) return;
    picking = false;
    const lat = e.latLng.lat();
    const lng = e.latLng.lng();
    setHome(lat,lng);
    placeHomeMarker({lat,lng});
    drawDayOverlay(new google.maps.LatLng(lat,lng));
  });

  document.getElementById("clearHome").onclick = () => {
    clearHome();
    if(homeMarker) homeMarker.setMap(null);
    clearOverlays();
  };



  ["toggleGood","toggleBad","toggleEho"].forEach(id=>{
    document.getElementById(id).onchange = () => {
      const h2 = getHome();
      if(h2) drawDayOverlay(new google.maps.LatLng(h2.lat, h2.lng));
    };
  });

// 下部シートの開閉
const sheet = document.getElementById("bottomSheet");
const toggle = document.getElementById("sheetToggle");

// ここで見つからない場合があるので、まずログで確認（あとで消してOK）
console.log("bottomSheet:", sheet, "sheetToggle:", toggle);

if(sheet && toggle){
  toggle.onclick = () => {
    sheet.classList.toggle("is-collapsed");
    google.maps.event.trigger(map, "resize");
  };
}

updateMiniBoards(); // ←ミニ盤を初回表示

initMonthDayPicker();//←picker 初期化

// ☰ ヘルプの開閉
const menuBtn = document.getElementById("menuBtn");
const helpModal = document.getElementById("helpModal");
const helpCloseBtn = document.getElementById("helpCloseBtn");
const helpCloseBg = document.getElementById("helpCloseBg");

function openHelp(){
  if(!helpModal) return;
  helpModal.classList.remove("is-hidden");
}
function closeHelp(){
  if(!helpModal) return;
  helpModal.classList.add("is-hidden");
}

if(menuBtn) menuBtn.onclick = openHelp;
if(helpCloseBtn) helpCloseBtn.onclick = closeHelp;
if(helpCloseBg) helpCloseBg.onclick = closeHelp;

// ☰ ヘルプ開閉（衝突しない版）
const menuBtnEl = document.getElementById("menuBtn");
const helpModalEl = document.getElementById("helpModal");
const helpCloseBtnEl = document.getElementById("helpCloseBtn");
const helpCloseBgEl = document.getElementById("helpCloseBg");

console.log("menuBtn:", menuBtnEl, "helpModal:", helpModalEl);

function openHelp(){
  if(!helpModalEl) return;
  helpModalEl.classList.remove("is-hidden");
  helpModalEl.style.display = "block"; // 念のため
}
function closeHelp(){
  if(!helpModalEl) return;
  helpModalEl.classList.add("is-hidden");
  helpModalEl.style.display = ""; // 戻す
}

if(menuBtnEl){
  menuBtnEl.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openHelp();
  }, { passive: false });
}

if(helpCloseBtnEl) helpCloseBtnEl.onclick = closeHelp;
if(helpCloseBgEl) helpCloseBgEl.onclick = closeHelp;

// 本命星セレクト（マスター版）
const honmeiSelect = document.getElementById("honmeiSelect");
if(honmeiSelect){
  // 初期値（セレクトの値を優先）
  currentHonmei = Number(honmeiSelect.value || 1);

  honmeiSelect.onchange = () => {
    currentHonmei = Number(honmeiSelect.value || 1);

    // ミニ盤更新
    if(typeof updateMiniBoards === "function") updateMiniBoards();

    // 地図再描画
    const h2 = getHome();
    if(h2) drawDayOverlay(new google.maps.LatLng(h2.lat, h2.lng));
  };
}

};     // ←これが initMap の終了

function placeHomeMarker(pos){
  if(homeMarker) homeMarker.setMap(null);
  homeMarker = new google.maps.Marker({
    map,
    position: pos,
    title: "自宅（中心）",
  });
}