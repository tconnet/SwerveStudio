---
name: channel-scheduling
description: How to schedule content on any Swerve linear channel in Frequency. Use it whenever you add new episodes to a channel's schedule, fill or clean up flexible time, or check a schedule. It holds the general rules for every channel; each channel's Programming Protocol in Swerve Studio adds that channel's own rules.
---

# Scheduling a Swerve channel

Swerve's linear channels play in Frequency. Each channel has a **Programming Protocol** in Swerve Studio
(Schedule → Edit Programming Protocol) with its own fixed blocks, series and hard rules. This skill holds the
**general rules** that apply to every channel. Where a channel's protocol and this skill disagree, the channel's
protocol wins. All times are US Eastern (ET); a week runs Monday 00:00 to Sunday 24:00.

## 1. Get the protocol

Download the channel's protocol before every schedule change:

```
GET https://swervestudio.vercel.app/api/schedule/protocols/<channel>
Authorization: Bearer <Swerve Studio API key>
```

`<channel>` is the Schedule name (e.g. `don-lemon`, `bulwark`) or the Frequency channel id. `GET /api/schedule/protocols`
lists the channels that have one. The document holds:

- **settings**: `active` (whether to schedule at all), `fallback`, `spacing`, `operator_email` (who to notify),
  `default_shelf_days`, `default_ext_shelf_days`, `dayparts` (minutes ET), `recompute_hours` (how far ahead to plan).
- **hard_rules**: the channel's own rules. Follow every one.
- **series**: every show the channel schedules, with its weekly `target` (airings per week, fixed blocks included),
  `effective_shelf_days`, `effective_ext_shelf_days`, `curve` (share of an episode's airings by day of age; day 1 =
  release day), `dayparts` (when it may air) and its live / placeholder programs.
- **fixed_blocks** / **fixed_blocks_by_day**: blocks that air at a set time, with their programs in play order.
  Everything else is **flexible time**.

## 2. General rules

### Before changing a schedule

1. Download the channel's protocol and follow this skill before every schedule change. If the protocol can't be
   downloaded, use the latest copy you downloaded and notify the channel operator.
2. If the protocol is switched off (`active` is false), make no schedule changes and notify the channel operator once.
3. A program whose series isn't in the channel's protocol is not scheduled on that channel; notify the channel operator.
4. If a series is in more than one channel's protocol, schedule its new episodes on each of those channels, each by
   its own protocol.

### Program's Length

5. Only schedule programs between 15 and 240 minutes long.

### Fixed blocks

6. Every program in a fixed block has a type:
   - **Live Event**: the series' live program, at its exact time. Never change its content.
   - **Premiere Placeholder**: the series' placeholder program. It plays whatever episode is inside it and may air
     any number of times.
   - **Regular Episode**: the series' newest episode, as its own program.
7. When a newer episode of a series arrives, every not-yet-aired Regular Episode slot of that series switches to it.
8. A fixed block starts at its set time (within its start tolerance) and ends when its program ends, not at the
   estimated end shown in the protocol. Whatever follows starts when it ends.
9. Programs inside one fixed block play back to back with no gap. If the block would run into the next fixed block
   beyond that block's tolerance, don't cut anything: keep the current airing and notify the channel operator.
10. If a fixed block's series has no program on file for the slot's type, leave the current airing and notify the
    channel operator.
11. Fixed blocks are exempt from shelf life and from the repeat-spacing rules.

### Freshness

12. An episode's release date (day 1) comes from the Master Tracker, never from the date its program was created in
    Frequency. If the release date can't be found, don't treat the episode as fresh; list it in the report.
13. An episode may air in flexible time while it is within its series' shelf life. When there isn't enough content
    within shelf life, it may air up to its extended shelf life. Library series (no shelf life) have no limit.
14. Don't schedule an episode in flexible time if it will already be past its shelf life when the first allowed
    schedule change starts.

### Filling flexible time

15. Give each position to the series furthest behind its weekly target that has an eligible episode, may air at that
    time (its dayparts) and passes the channel's spacing rule. Within a series, the curve decides which episode.
    Newer episodes win ties.
16. When no series is owed airings or nothing fits, use the channel's fallback.

### Changing the schedule

17. Change as little as possible: keep existing airings that still follow the rules. Replace, in this order: airings
    past their shelf life, then airings of series ahead of their weekly target, then older episodes of a series whose
    newer episode is short of airings.
18. Never remove the only airing of another title that is still within its shelf life.
19. Never leave a gap and never overlap, to the second. If the only way to fill the time exactly is to bend a rule
    (for example a short title past its shelf life), do it as a rare edge case and list each one in the report.
20. If no plan can follow the hard rules for part of the schedule, leave that part as it is and report it to the
    channel operator by email.
21. Days that aren't built yet may be built.
22. After every change, read the schedule back from Frequency and confirm every airing is where you planned it.

## 3. Report

After each run, say what you placed (show, episode, airing times), what you replaced, every rule you had to bend,
anything you left for the channel operator, and the read-back result.
