"""Review: a person plays each draft clip and decides whether to keep it.

This is one of the two paths to a publish kit, and it has three deliberate limits:

- It needs a person at a keyboard. There is no flag that approves clips
  automatically, and it refuses to run when input is piped in.
- "Keep" unlocks only after the clip has been opened and enough time has
  passed to play it through. Redaction depends on the transcriber hearing
  names correctly, so a full listen is the last safeguard.
- A clip whose leak check heard something stays locked until the person
  says, by name, that what it heard is not a personal detail.

The web app (``baitreel open``) is the more comfortable way to do the same
thing, and the only place to fix a redaction or trim a clip.
"""

from __future__ import annotations

import platform
import subprocess
import sys
import time
from pathlib import Path

from rich.console import Console
from rich.panel import Panel
from rich.prompt import Prompt

from . import leakcheck, pipeline, publish, workspace
from .fieldguide import guide
from .models import Bait, Draft, LeakReport


def _open(path: Path) -> None:
    """Open the clip in the system's video player."""
    system = platform.system()
    if system == "Darwin":
        subprocess.run(["open", str(path)], check=False)
    elif system == "Windows":
        subprocess.run(["cmd", "/c", "start", "", str(path)], check=False)
    else:
        subprocess.run(["xdg-open", str(path)], check=False)


def _clock(seconds: float) -> str:
    return f"{int(seconds // 60)}:{int(seconds % 60):02d}"


def describe(draft: Draft, number: int, total: int, leak: LeakReport | None = None) -> Panel:
    spec = draft.spec
    lines = [
        f"[bold red]{spec.tactic.name}[/]  {spec.tactic.plain_label}",
        f"[dim]{_clock(spec.call_time)} into the call, {spec.duration:.0f} seconds long, "
        f"spotted by {draft.flag.spotter}[/]",
        "",
        f"[italic]“{draft.flag.quote}”[/]",
    ]
    if draft.flag.why:
        lines += ["", f"[dim]Why it was flagged:[/] {draft.flag.why}"]
    lines += ["", f"[green]Counter-move:[/] {spec.tactic.counter_move}"]
    if draft.redactions:
        lines += ["", "[bold]Bleeped and masked in this clip[/] (shown only here, on your screen):"]
        lines += [f"  {r.kind}: {r.original}" for r in draft.redactions]
    else:
        lines += [
            "",
            "[dim]No personal details were found in this clip. Listen for any that were missed.[/]",
        ]
    if draft.card_status != "reviewed":
        lines += [
            "",
            "[yellow]This Field Guide card is a draft that no human reviewer has signed off yet.[/]",
        ]
    if leak is not None and leak.findings:
        lines += [
            "",
            "[bold red]The leak check heard this in the finished clip[/] (shown only here):",
        ]
        lines += [
            f"  {_clock(f.at)}  {f.kind}: {f.heard}  [dim]({f.reason})[/]" for f in leak.findings
        ]
        if leak.dismissed_by:
            lines += [f"  [dim]{leak.dismissed_by} listened and said these are not personal.[/]"]
        else:
            lines += [
                "  Fix it in the web app ([bold]baitreel open[/]), or cut again with --allow WORD.",
                "  If you listen and it is not a personal detail, choose [bold]n[/]ot personal.",
            ]
    elif leak is not None:
        lines += ["", "[dim]Leak check: nothing that sounds like a personal detail was heard.[/]"]
    return Panel("\n".join(lines), title=f"Catch {number} of {total}: {spec.id}", expand=False)


def run(bait: Bait, drafts: list[Draft], console: Console | None = None) -> list[Path]:
    """Walk a person through the drafts. Returns the folders of the publish kits made."""
    console = console or Console()
    pending = [d for d in drafts if d.status == "draft"]
    if not pending:
        console.print("Nothing left to review for this bait.")
        return []
    if not sys.stdin.isatty():
        console.print(
            "[yellow]Review needs a person at a keyboard, so nothing was approved or exported.[/]\n"
            f"When you are ready, run: [bold]baitreel open[/] (in your browser) "
            f"or [bold]baitreel review {bait.id}[/] (here)"
        )
        return []

    console.print(
        "\nPlay each clip all the way through, with sound, before you decide.\n"
        "Listen for any name, number or address that should not be there.\n"
        "Check the SCAMMER and SCAMBAITER tags too. They are a model's reading of the\n"
        "conversation. If any are wrong, run the cut again with --no-speaker-labels.\n"
    )
    approver = Prompt.ask(
        "Your name or handle, for the approval record", default=bait.rights.attested_by
    )
    kits: list[Path] = []
    for number, draft in enumerate(pending, start=1):
        catch = workspace.catch_dir(bait.id, draft.spec.id)
        if not pipeline.is_current(bait.id, draft):
            console.print(
                f"[yellow]{draft.spec.id} has not been rendered since it last changed.[/] "
                "Open the web app to finish it: [bold]baitreel open[/]\n"
            )
            continue
        with console.status("Listening to the finished clip for personal details..."):
            leak = pipeline.leak_for(bait.id, draft.spec.id)
        console.print(describe(draft, number, len(pending), leak))
        opened_at: float | None = None
        while True:
            choices = ["p", "k", "t", "s", "q"] + (["n"] if not leak.clear else [])
            choice = Prompt.ask(
                "[bold]p[/]lay   [bold]k[/]eep   [bold]t[/]hrow back   [bold]s[/]kip for now   "
                + ("[bold]n[/]ot personal   " if not leak.clear else "")
                + "[bold]q[/]uit",
                choices=choices,
                show_choices=False,
            )
            if choice == "p":
                _open(catch / "clip.mp4")
                opened_at = opened_at or time.monotonic()
            elif choice == "n":
                if opened_at is None:
                    console.print("Play the clip first, and listen for what the check heard.")
                else:
                    leak = leakcheck.dismiss(bait.id, draft.spec.id, approver)
                    console.print("Noted in the approval record.")
            elif choice == "k":
                waited = time.monotonic() - opened_at if opened_at else 0.0
                if not leak.clear:
                    console.print(
                        "The leak check heard something in this clip. Fix it in the web app, "
                        "or choose n if you have listened and it is not a personal detail."
                    )
                elif opened_at is None:
                    console.print(
                        "Play the clip first. Keep unlocks once you have watched it through."
                    )
                elif waited < draft.spec.duration:
                    console.print(
                        f"Keep unlocks after a full play-through "
                        f"({draft.spec.duration - waited:.0f} seconds to go)."
                    )
                else:
                    kit = publish.publish(
                        bait, draft, guide()[draft.spec.tactic.id], approver, leak, "terminal"
                    )
                    draft.status = "keeper"
                    workspace.save(catch / "draft.json", draft)
                    publish.log_decision(bait.id, draft.spec.id, "keeper", waited, "terminal")
                    kits.append(kit)
                    console.print(f"[green]Keeper.[/] Publish kit: {kit}\n")
                    break
            elif choice == "t":
                draft.status = "throwback"
                workspace.save(catch / "draft.json", draft)
                waited = time.monotonic() - opened_at if opened_at else 0.0
                publish.log_decision(bait.id, draft.spec.id, "throwback", waited, "terminal")
                console.print("Thrown back.\n")
                break
            elif choice == "s":
                console.print("Skipped. It will be here next time.\n")
                break
            else:
                return kits
    return kits
