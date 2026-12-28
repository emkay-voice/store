#!/usr/bin/env python3
"""Pick the skills the nightly test (tools/test_skills.mjs) tries next.

The same skills the store lists (tools/build.py: klondike tier 1, on PyPI,
not archived), minus the ones Emkay ships, in this order:
  1. never tested
  2. tested on an older version than PyPI's
  3. tested longest ago, if more than RETEST_DAYS ago
Entries in data/compat.json without "tested" were written by hand (a
reason the test cannot see, such as CORS for a site the skill only reads
when asked); those are never retested.

With --place home, the same for the test on a real OVOS
(tools/test_home.py, data/compat-home.json): Emkay Home's own skills are
skipped instead of Emkay's, nothing that only makes sense in the browser
(data/where.json "emkay") is tried, and what is broken in the browser goes
first - that is what the store hides until this test has tried it.

Skills, and the plugin kinds in PLUGIN_KINDS.
Writes a JSON list of {package, version, skill_id, kind, api_key, examples, provider}
to stdout.
Usage: python tools/candidates.py [--max N] [--place emkay|home]
"""
import argparse
import datetime
import json
import re
import sys

from build import EMKAY, KLONDIKE, REPO, home_packages, load, norm, read_compat, where_of, where_rules

RETEST_DAYS = 30

#: results the test itself got wrong: tried again at the next run, as soon
#: as the test that wrote them is fixed (no examples was "untested", a
#: provider has none; an install the panel lost track of said "[object Object]")
RETEST_REASONS = re.compile(r"has no examples to try|\[object Object\]|\{\"raw\"")

#: the plugin types the test can try, by klondike's component_type; more
#: come as their checks are written (see tools/test_skills.mjs, CHECKS)
PLUGIN_KINDS = {"TTS Plugin": "tts", "STT Plugin": "stt", "Translate Plugin": "translate",
                "Detect Plugin": "lang_detect", "Solver Plugin": "solver",
                "Pipeline Plugin": "pipeline",
                # the test only sees that these load (their entry point
                # imports): what they do needs a house, a calendar or the panel
                "Home Plugin": "home", "Calendar Plugin": "calendar",
                "Page Plugin": "panel_page", "Chat Plugin": "chat",
                "Transformer Plugin": "transformer",
                # Emkay Home only (data/where.json): the listener's parts
                "Wake Word Plugin": "wake_word", "Vad Plugin": "vad",
                "Microphone Plugin": "microphone",
                # only those in data/where.json "phal" (taken())
                "PHAL Plugin": "phal",
                # ovos-skill-adventure's adventures (entry point ovos.adventure):
                # data for that skill, only loaded; they need it installed
                "Adventure Plugin": "adventure",
                # one broadcaster or site for the radio or the television: shown
                # on their pages (data/categories.json "sources"), only loaded
                "Radio Source Plugin": "radio_source", "TV Source Plugin": "tv_source"}


def kind_of(s):
    """"skill", a plugin kind from PLUGIN_KINDS, "media_provider", or None
    (not tested)."""
    if s.get("type_group") == "Skill":
        return "skill"
    # OCP's MediaProviders (opm.media.provider: ovos-media-provider-pyradios,
    # -somafm, -news, ...), which replace the old OCP search skills; klondike
    # files them as "Provider Plugin"
    name = s.get("package_name") or s.get("name") or ""
    if s.get("component_type") == "Provider Plugin" and "media-provider" in name:
        return "media_provider"
    # transformers by their name: klondike files audio transformers as
    # "Audio Plugin" (with the audio backends) and TTS transformers as "TTS
    # Plugin" (ovos-tts-transformer-sox-plugin), where the TTS check would fail
    if "-transformer" in name.replace("_", "-").lower():
        return "transformer"
    return PLUGIN_KINDS.get(s.get("component_type"))


def left_out() -> set:
    """Packages never in the store, nor tested (data/where.json "left_out")."""
    from build import where_rules
    return set(where_rules()["left_out"])


def taken(s) -> bool:
    """Whether the store looks at this klondike entry at all.

    Klondike's tier 1 ("Looks Complete": a manifest, on PyPI, a release or
    in OVOS' own store), on PyPI and not archived. One exception: OCP's
    MediaProviders from OpenVoiceOS itself, which are tier 2 only because
    they have no GitHub release yet (alphas on PyPI); they replace the old
    OCP search skills, which are tier 1."""
    if not s.get("on_pypi") or not s.get("package_name") or s.get("archived"):
        return False
    if norm(s["package_name"]) in left_out():   # data/where.json: never in the store
        return False
    if "concept" in (s.get("tags") or []):   # the topic concept (design: guide/repo.md)
        return False
    # PHAL: only what a user picks for themselves (data/where.json "phal"),
    # not a device's own plumbing; and only what really is one (klondike
    # also files ovos-peer-persona-plugin as a PHAL plugin)
    if kind_of(s) == "phal":
        from build import where_rules as w
        return norm(s["package_name"]) in w().get("phal", [])
    if s.get("tier") == 1:
        return True
    return (kind_of(s) == "media_provider" and s.get("tier") == 2
            and s.get("author") == "OpenVoiceOS")


def english_examples(s) -> list:
    """The skill's example utterances in English (what Emkay's test speaks)."""
    loc = (s.get("locale_content") or {}).get("en-us") or {}
    return [e for e in (loc.get("examples") or s.get("examples") or []) if isinstance(e, str)][:3]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=8)
    ap.add_argument("--only", default="",
                    help="comma-separated packages to test now, whatever their turn "
                         "(e.g. right after an upstream fix is released)")
    ap.add_argument("--place", choices=("emkay", "home"), default="emkay",
                    help="emkay: the test in the browser; home: on a real OVOS")
    args = ap.parse_args()
    home = args.place == "home"
    only = {norm(p) for p in args.only.split(",") if p.strip()}
    try:
        builtin = home_packages() if home else {norm(v.split("==")[0]) for v in load(EMKAY).get("versions", [])}
    except Exception as e:
        print(f"no build.json for {args.place}: {e}", file=sys.stderr)
        builtin = set()
    in_browser = read_compat("data/compat.json")
    compat = read_compat("data/compat-home.json") if home else in_browser
    where = where_rules()
    today = datetime.date.today()
    try:   # the wheels the store built (tools/build_wheels.py)
        built = set(load("https://store.emkay.ai/wheels/index.json"))
    except Exception:
        built = set()
    picks, seen = [], set()
    for s in load(KLONDIKE):
        pkg = s.get("package_name")
        kind = kind_of(s)
        if not kind or not taken(s):
            continue
        key = norm(pkg)
        if key in seen or key in builtin:
            continue
        seen.add(key)
        placed = where_of(key, where, "untested", "untested")
        if home and placed == ["emkay"]:
            continue                       # only makes sense in the browser
        if not home and placed == ["home"]:
            continue                       # needs the house (home brands, wake words ...)
        if key in where.get("hardware", {}):
            continue                       # the test machines have no such hardware
        # on a real OVOS, what the browser could not run goes first
        first = 0 if home and (in_browser.get(key) or {}).get("status") == "broken" else 1
        c = compat.get(key)
        version = s.get("pypi_latest") or s.get("pypi_version") or ""
        if only:
            if key not in only:
                continue
            try:   # klondike crawls nightly; a release from today is newer
                version = load(f"https://pypi.org/pypi/{pkg}/json")["info"]["version"]
            except Exception:
                pass
            rank = (0, 0)
        elif c is None:
            rank = (0, first)
        elif "tested" not in c:
            continue                       # written by hand
        elif c.get("version") != version:
            rank = (1, 0)
        elif RETEST_REASONS.search(c.get("reason", "")):
            rank = (1, 0)
        elif norm((re.search(r"ERROR: ([A-Za-z0-9._-]+)", c.get("reason", "")) or [None, ""])[1]) in built \
                and "no pure-Python wheel" in c.get("reason", ""):
            rank = (1, 0)      # it lacked a wheel the store has built since
        else:
            age = (today - datetime.date.fromisoformat(c["tested"])).days
            if age <= RETEST_DAYS:
                continue
            rank = (2, -age)
        picks.append((rank, -(s.get("stars") or 0), {
            "package": pkg, "version": version, "skill_id": s.get("skill_id") or "",
            "kind": kind, "api_key": bool(s.get("requires_api_key")),
            "examples": english_examples(s) if kind in ("skill", "pipeline") else [],
            # a common reading provider: it has no examples of its own (the
            # reading pipeline speaks for it); the test also finds common
            # query and media search providers by their class in Emkay
            "provider": bool(s.get("pipeline")) or "provider" in (s.get("tags") or [])}))
    picks.sort(key=lambda p: (p[0], p[1]))
    out = [p[2] for p in picks[:args.max]]
    print(f"{len(picks)} skills want a test; trying {len(out)}", file=sys.stderr)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
