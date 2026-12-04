# Undervisited Radar: Rank the Next Roblox Breakout

Entry for the make.fun competition
`u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4` (pot $500).

The program reads one snapshot of Roblox game records from
`/input/<id>.in` and writes a ranked shortlist of the eligible games
(under 25,000 visits) most likely to pass 100,000 visits within the
following 30 days to `/output/<id>.out`, as
`{"ranked": ["g123", ...]}` (at most 10 ids). For local testing it also
honours `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` (defaults `/input`
and `/output`). Node 22, standard library only, deterministic, and each
run takes ~0.2 s.

## How it ranks

1. **Week type from the data.** The median ratio of the last 3 days' to
   the first 3 days' daily visits across the established (≥25k) games
   reveals the week: viral weeks drift up (~1.34), normal weeks are flat
   (~1.0), quiet weeks drift down (~0.9), and no-breakout weeks fall
   furthest (~0.77). Below 0.84 the snapshot looks like a no-breakout
   week, so the answer is an empty list — the only answer that scores
   there.
2. **Robust recent level.** Median of the last 3 daily visits, each
   winsorized at 3× the previous week's median, so a one-day spike
   cannot inflate the level.
3. **Growth with persistence.** Log-linear slope of daily visits (last
   7 days blended with the full window since release, capped at 0.2/day),
   shrunk by how much of it is likely to last: games whose days mostly
   rise keep their growth, lone-spike last days are penalised, and the
   whole factor scales with the week drift. Growth then decays
   exponentially (tau 40 days) and the 30-day total is projected day by
   day. Games 60+ days old never broke out in practice and are excluded;
   games 45+ days old are discounted. Brand-new games with a strong
   first day get a small default growth.
4. **Staying power.** Favorites share and session length act as
   multipliers on the projection.
5. **Ranking and list length.** Games are ranked by projected 30-day
   visits divided by the visits still needed to reach 100k. Only games
   clearing a bar are picked, capped by week type (10 viral, 7 normal,
   2 quiet): a wrong pick pushes correct picks down and inflates the
   score divisor, so short lists win in quiet weeks.

## Practice results (official reference checker, bar 0.4)

| case | score | case | score |
| ---- | ----- | ---- | ----- |
| ex1  | 1.00 ✅ | p07 (viral) | 0.70 ✅ |
| p01 (quiet) | 0.39 ❌ | p08 (viral) | 0.87 ✅ |
| p02 (quiet) | 0.77 ✅ | p09 (viral) | 0.50 ✅ |
| p03 (quiet) | 0.77 ✅ | p10 (none) | 1.00 ✅ |
| p04 (normal) | 0.54 ✅ | p11 (none) | 1.00 ✅ |
| p05 (normal) | 0.64 ✅ | p12 (none) | 1.00 ✅ |
| p06 (normal) | 0.69 ✅ | | |

11 of 12 practice cases pass the 0.4 bar plus ex1 at 1.00. p01 misses:
its second breakout was a 3-day-old game whose daily visits were
already declining at the snapshot — nothing in the snapshot predicts it.

## Files

- `main.ts` — the program (entrypoint).
- `LICENSE` — MIT.
