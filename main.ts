// Undervisited Radar: rank the Roblox games most likely to pass 100k visits
// in the 30 days after the snapshot.
//
// Model (fitted on the 12 public practice snapshots):
//   * Week type is read off the data: the median last-3-days / first-3-days
//     daily-visits ratio of the established (>=25k) games. Viral weeks drift
//     up (~1.34), normal weeks are flat (~1.0), quiet weeks drift down
//     (~0.9), no-breakout weeks fall furthest (~0.77). Below 0.84 the
//     snapshot looks like a no-breakout week, so the answer is empty.
//   * For each eligible game (<25k visits, released <60 days ago) the recent
//     daily level is the median of the last 3 days, winsorized against the
//     previous week's median so a one-day spike cannot inflate it.
//   * Growth is the log-linear slope of daily visits (last 7 days blended
//     with the full window), capped, then shrunk by a persistence factor:
//     games whose days mostly rise (up-day fraction) keep their growth,
//     spiky last days are penalised, and the whole factor scales with the
//     week drift above. Growth then decays exponentially (tau 40d) and the
//     30-day total is projected day by day.
//   * Staying power adjusts the projection: favorites share and session
//     length act as multipliers; games 45+ days old are discounted.
//   * Games are ranked by projected 30-day visits / visits still needed to
//     reach 100k. Only games clearing a bar are picked, and the list is
//     capped by week type (10 viral, 7 normal, 2 quiet) because a wrong
//     pick both pushes correct picks down and inflates the score divisor.
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const IN_DIR = process.env.MAKEFUN_INPUT_DIR || "/input";
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// Least-squares slope of log(value) against x.
const logSlope = (xs, ys) => {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  return sxx > 0 ? sxy / sxx : 0;
};

function rank(snap) {
  const games = snap.games || [];
  // Platform drift from established games: median of (mean last 3 days /
  // mean first 3 days). Identifies the week type without any label.
  const drift = [];
  for (const g of games) {
    if (g.visits < 25000) continue;
    const d = g.daily_visits, n = d.length;
    const a = (d[0] + d[1] + d[2]) / 3, b = (d[n - 3] + d[n - 2] + d[n - 1]) / 3;
    if (a > 0) drift.push(b / a);
  }
  drift.sort((x, y) => x - y);
  const D = drift.length ? drift[Math.floor(drift.length / 2)] : 1;
  // Week growth factor: 0 at drift 0.75, 1 at drift 1.20.
  const wf = Math.min(Math.max((D - 0.75) / 0.45, 0), 1);
  const weekF = 0.4 + 0.6 * wf;

  const scored = [];
  for (const g of games) {
    if (g.visits >= 25000) continue;              // not eligible
    const d = g.daily_visits, n = d.length, age = g.days_since_release;
    if (age >= 60) continue;                      // no breakout at 60+ days in practice
    const start = Math.max(0, n - age);           // days since release only

    // Robust recent level: median of last 3 days, each capped at 3x the
    // median of the previous week so a spike cannot inflate the level.
    const early = d.slice(Math.max(start, n - 7), Math.max(start, n - 3)).filter((v) => v > 0);
    const cap = 3 * (early.length ? median(early) : 1);
    const last3 = d.slice(n - 3).map((v) => Math.min(v, cap));
    let level = median(last3);
    if (age <= 3) level = Math.max(level, Math.min(d[n - 1], cap));
    if (level <= 0) {
      let nz = 0;
      for (let i = n - 1; i >= start; i--) if (d[i] > 0) { nz = d[i]; break; }
      level = nz * 0.5;
    }
    if (level <= 0) continue;

    // Spike guard: is the last day a lone spike vs the previous days?
    const prev = d.slice(Math.max(0, n - 7), n - 1).filter((v) => v > 0);
    const prevMed = prev.length >= 3 ? median(prev) : 0;
    const jump = prevMed > 0 ? d[n - 1] / prevMed : 1;
    const dw = d.slice();
    if (prevMed > 0 && jump > 4) dw[n - 1] = Math.round(prevMed * 4);

    // Log-linear growth: last 7 days blended with the full window.
    const fit = (from) => {
      const xs = [], ys = [];
      for (let i = Math.max(start, from); i < n; i++) {
        if (dw[i] > 0) { xs.push(i); ys.push(Math.log(dw[i])); }
      }
      if (xs.length >= 3) return logSlope(xs, ys);
      if (xs.length >= 2) return (ys[ys.length - 1] - ys[0]) / Math.max(xs[xs.length - 1] - xs[0], 1);
      return 0;
    };
    let growth = 0.3 * fit(n - 7) + 0.7 * fit(start);
    growth = Math.min(Math.max(growth, -0.05), 0.2);

    // Persistence: up-day fraction and week type decide how much growth survives.
    let up = 0, cnt = 0;
    for (let i = Math.max(start + 1, n - 6); i < n; i++) {
      if (d[i] > 0 && d[i - 1] > 0) { cnt++; if (d[i] >= d[i - 1]) up++; }
    }
    const upF = cnt ? up / cnt : 0.5;
    let ge = growth * (0.45 + 0.9 * upF) * weekF;
    if (prevMed > 0 && jump > 4) ge *= 0.3;
    // Brand-new games with a strong first day get a small default growth.
    const npts = dw.slice(Math.max(start, n - 7)).filter((v) => v > 0).length;
    if (npts <= 3 && level >= 500) ge = Math.max(ge, 0.03 * weekF);
    if (ge < 0) ge = Math.max(ge, -0.03);

    // Project 30 days: growth decays exponentially (tau 40 days), then flat.
    let proj = 0, logL = Math.log(level);
    for (let t = 1; t <= 30; t++) { logL += ge * Math.exp(-(t - 1) / 40); proj += Math.exp(logL); }

    // Staying power: favorites share and session length.
    const fav = g.favorites / Math.max(g.visits, 1);
    const q = Math.min(Math.max(0.75 + 6 * fav, 0.6), 1.25)
      * Math.min(Math.max(0.8 + 0.02 * g.avg_session_min, 0.7), 1.2);
    const ageF = age >= 45 ? 0.3 : 1;
    scored.push({ id: g.id, s: (proj * q * ageF) / (100000 - g.visits) });
  }
  scored.sort((a, b) => b.s - a.s);

  if (D < 0.84) return [];                        // looks like a no-breakout week
  const strong = scored.filter((r) => r.s >= 0.7);
  let count = 0;
  if (D >= 1.15) count = Math.min(10, strong.length);
  else if (D >= 0.95) count = Math.min(7, strong.length);
  else count = Math.min(2, strong.length);
  if (count > 0 && scored.length && scored[0].s < 0.3) count = 0;
  return scored.slice(0, count).map((r) => r.id);
}

function main() {
  const files = readdirSync(IN_DIR).filter((f) => f.endsWith(".in"));
  if (!files.length) throw new Error("no .in file in " + IN_DIR);
  files.sort();
  const name = files[0];
  const snap = JSON.parse(readFileSync(join(IN_DIR, name), "utf8"));
  const ranked = rank(snap);
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, name.replace(/\.in$/, ".out")), JSON.stringify({ ranked }) + "\n");
}
main();
