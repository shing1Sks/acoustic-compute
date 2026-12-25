# Paper plan (pinned 2026-12-24)

**Title:** Compute is Everywhere
**Subtitle:** a working DIY GPU

Plain, natural writing in the owner's voice. Clean, not long. The owner comments on the side while it's written.

## Flow

1. **Where compute comes from.** Transistors; AND/OR operations as the base of today's computing (with images of
   transistors and the gate basics).
2. **Physical compute so far.** Cite the research that opened physical / analog computing, and why it matters more today.
   Cite the few companies building it as real processors today.
3. **The theme.** Make compute more accessible; look beyond traditional compute; why that matters and what it can do.
4. **Wave physics as compute.** Set against the transistor picture: waves that overlap add, and that adding is a
   multiply-add. Go a little deeper, and show how it can be pushed toward steerable (programmable) compute.
   Summarise the physics and the maths cleanly.
5. **Short proof on a plain laptop.** Very brief: by configuring and tuning the laptop's built-in mic, speakers and other
   sources (with their specs), we reached ... (the earlier sound / light / heat results).
6. **The DIY GPU.** The design and the plan, with photos. Then how it works.
7. **Benchmarks and where it can go.** The measured numbers; where it can be pushed; that for about $30-40 you have
   in-house processing — very weak next to traditional compute, but with a lot of promise; why an industrial,
   light-based medium may be the future of efficient compute.

Separate threads that must appear: the nonlinearity (done on the laptop between passes) as the bottleneck;
energy (not yet measured — see open question).

## Format

A template the owner can comment on (Google Doc), plus LaTeX source and a custom HTML-based PDF renderer for the paper look.
To be set up after the owner's go.

## Open

- Energy: what claim, against what (nothing measured yet).
- Prior work to position against (see the review in chat, 2026-12-24).

## Decisions, 2026-12-25 (after draft 2 critique)

- Two-column A4; formal section titles; technical abstract; laptop tests = short "preliminary tests" section.
- No delay-line / SAW citation (owner: overdoing it).
- Keep "DIY GPU" title; label measured vs estimated numbers.
- Added: model/error/capacity maths (Sec 4.2), compute distribution B7 (figure from code counts), the
  "usable 16 million" problem stated as H_T E ~ W with sparse E.

## Next (owner present, rig connected, quiet room)

- E1 error vs terms per row (2,3,5,7,10) -> measured throughput ceiling (replaces ~750 est.)
- E2 sign trick on/off; E3 error vs repeats 1..12; E4 repeat key runs another day after recalibration
- E5 rough power (laptop draw, drive power at the disc)
- Research: multi-instant readout with sparse E to use more of the raw 8M/receiver; push game fps
- Owner decides Outlook tone (conclusions vs outlook)
