# Scheduling rules not yet in Swerve Studio (review, Dec 15)

These rules are followed by the scheduling tasks but live only in Claude's task files, memory or planner code.
For each: **Add** = I suggest putting it in the Studio protocol · **Drop** = I suggest retiring it · **Decide** = needs your call.
Nothing changes until you say so.

**Javi's decisions (Dec 15):** Both: #1 ✓ · #2 → if the protocol can't be downloaded, use the latest downloaded copy and notify the channel operator · #3–#12 ✓ · #13 → programs must be 15–240 min; don't schedule shorter or longer ones · #14 ✓ · #15 ✓ · #16 → report to the operator by email · #17 → building empty days is fine (remove) · #18, #19 removed · #20 ✓ (procedures). Don Lemon: #21, #22, #23, #25, #26, #27, #28, #29 removed · #24 → Claude also creates the live-stream overlay programs. Bulwark: #30, #32, #34, #36, #37 removed · #31 ✓ · #35 removed (covered by #4 + #7) · #33 open. Many rules may be implicit in others; rework another day.

## Both channels

| # | Rule | Suggest |
|---|---|---|
| 1 | If the protocol is switched off (not "Live"), change no schedule and notify once. | Add |
| 2 | If the protocol can't be downloaded, change nothing on that channel. | Add |
| 3 | Block types: Live Event = the live program on time; Premiere Placeholder = the placeholder program; Regular Episode = the series' newest episode. | Add |
| 4 | When a newer episode arrives, every not-yet-aired Regular Episode block of that series switches to it. | Add |
| 5 | Fixed blocks are exempt from shelf life and spacing. | Add |
| 6 | A fixed block lasts its program's real length; the flexible time after it absorbs the difference. | Add |
| 7 | Programs in one block play back to back; if the block would run into the next one, notify instead of cutting. | Add |
| 8 | If a block's series has no program for its type, leave the current airing and notify. | Add |
| 9 | Release date (day 1) comes from the Master Tracker, never the Frequency created date. If unknown: don't air it as fresh, list it. | Add |
| 10 | Change as little as possible: keep airings that still follow the rules; replace stale first, then series ahead of target, then older episodes. | Add |
| 11 | Never remove the only airing of another fresh title. | Add |
| 12 | An episode already expired at the first allowed change time gets no airings. | Add |
| 13 | Short videos (< 13 min) are paired into one program; it counts as one airing. | Add |
| 14 | A program whose series isn't in the protocol isn't scheduled; notify. | Add |
| 15 | Schedule a program on every channel whose protocol has its series with a target > 0 or a fixed block. | Decide (puts Bulwark Daily, Next Level, Focus Group on Don Lemon) |
| 16 | If no plan meets the hard rules for a stretch, leave it and report. | Add |
| 17 | Don't build days that aren't built yet. | Decide (Bulwark builds a new episode's shelf-life days) |
| 18 | Nightly QC 11 PM: checks tomorrow 7 AM → 7 AM, newest episodes airing, no expired content, fixed blocks right; fixes what fails. | Add |
| 19 | Daily cleanup 2 PM (Don Lemon) / 12 PM (Bulwark): removes expired content from the next 48 h. | Add |
| 20 | Detailed fill maths (quota formula, curve tie-breaks, 0.5 threshold). | Keep in procedures (it's "how") |

## Don Lemon

| # | Rule | Suggest |
|---|---|---|
| 21 | Programs that never air: 9997434, 9977432, 10071166. | Add (as a list on the page) |
| 22 | Per-title exceptions (release-date overrides) and hand-edited time spans that never move — kept in local files. | Add (move them into Studio) |
| 23 | Never edit placeholder content; report a placeholder not updated in 3+ days. | Add |
| 24 | Live-stream overlays (you create them) sit on top of the live backups; that overlap is intended. | Add |
| 25 | Placeholder airings not in the current fixed blocks are removed. | Add |
| 26 | Vault email: one per run, only for newly placed Vault airings; push notification if email fails. | Add |
| 27 | Planner never schedules programs over 2 h (Bulwark protocol says 3 h). | Decide (2 h or 3 h) |
| 28 | Expired titles may be used as tiny fillers to fill a gap exactly (your "edge case" rule). | Add |
| 29 | DST weeks are re-planned by hand. | Add |

## Bulwark

| # | Rule | Suggest |
|---|---|---|
| 30 | Changes start tomorrow 7:00 AM (Don Lemon: 6:00 AM). | Add |
| 31 | Trio, MAGA Mondays, Bulwark on Sunday, Morning Shots count as Bulwark Takes; Pakman only full episodes > 45 min. | Add |
| 32 | Fewer than 4 fresh episodes → most recently expired ones, and notify. | Add (notification part) |
| 33 | Placeholders are refreshed only when not on air; if the newest episode is 3+ days old, leave it and report. | Add |
| 34 | A cue-point fix makes a new program: use the new one from then on, never add airings of the old one. | Add |
| 35 | Takes 5 PM block keeps the previous Takes if the newest doesn't fit before 6 PM. | Add |
| 36 | When fixed blocks change, rebuild the whole built schedule (Don Lemon: only 48 h). | Decide |
| 37 | Premiere timing uses the podcast feed's publish time, not YouTube's. | Add |

## Conflicts to resolve

1. Both protocols still say Claude writes weekly suggested targets → remove that line (you said no suggestions).
2. Don Lemon hard rule says fixed blocks hold ±20 s, but the Morning Block allows ±5 min.
3. Bulwark Takes block: protocol says "newest fresh episodes, filled to the block's length"; tasks air ONE newest episode at its real length.
4. Bulwark Daily's note allows 7 days on Sundays/Monday mornings, but Bulwark has no extended shelf life.
5. Don Lemon planner ignores weekly targets and curves (it fills by freshness), and never places Monique, Jolly Good Ginger, Bulwark Daily, Next Level or Focus Group in flexible time.
6. Lemon Vault has a weekly target of 20, but the rules also make it the last-resort fallback (no limit).
7. Focus Group on Don Lemon: target 3 flexible airings, but its curve is 0/0, so it can never get one.
8. Don Lemon pending episodes are dropped after 3 days, though Hot Topics / Lemon LIVE at 5 now have 4–6 days.
9. Bulwark protocol: "Other Don Lemon content does not air on The Bulwark", but the tasks allow Hot Topics / LL5 flexible airings there.
