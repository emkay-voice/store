#!/usr/bin/env python3
"""The nightly skill test on a real OpenVoiceOS (emkay-voice/store#12).

The same idea as tools/test_skills.mjs, which tries skills in Emkay (the
browser), but on a normal OVOS: ovos-docker's own images, the ones Emkay
Home runs. For each candidate (tools/candidates.py --place home):

  * a fresh ovos-core container, with the package in its skills.list, so it
    is installed the way ovos-docker installs skills (uv + OVOS' constraints);
  * a skill must load and answer its own examples on the bus;
  * a plugin is loaded and used once (one sentence through a TTS, one
    translation ...), timed and measured: what takes long or much memory is
    marked "heavy" (the store says it needs a strong machine).

Results go into data/compat-home.json. They come from GitHub's x86 runners,
so a Raspberry Pi can differ; "ran_on" says where.

  python3 tools/test_home.py candidates.json

CONTAINER (docker, or podman) and OVOS_VERSION (alpha) can be set.
"""
import json
import os
import platform
import re
import subprocess
import sys
import tempfile
import threading
import time
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
COMPAT = REPO / "data/compat-home.json"
CT = os.environ.get("CONTAINER", "docker")
TAG = os.environ.get("OVOS_VERSION", "alpha")
BUS_IMAGE = f"docker.io/smartgic/ovos-messagebus:{TAG}"
CORE_IMAGE = f"docker.io/smartgic/ovos-core:{TAG}"
RAN_ON = f"{platform.machine()}, ovos-docker {TAG}" + (", GitHub Actions" if os.environ.get("CI") else "")

#: how long ovos-core may take to install and load one package
LOAD_TIMEOUT = 600
#: what makes a plugin "heavy": its first use took longer, or its process grew bigger
HEAVY_SECONDS = 60
HEAVY_MB = 1500

T0 = time.time()


def log(m):
    print(f"[{time.time() - T0:.0f}s] {m}", flush=True)


def sh(*args, check=False, timeout=None):
    return subprocess.run(args, capture_output=True, text=True, check=check, timeout=timeout)


# ------------------------------------------------------------ containers
def start_bus():
    sh(CT, "rm", "-f", "store_test_bus")
    sh(CT, "run", "-d", "--name", "store_test_bus", "--network", "host", BUS_IMAGE, check=True)


def start_core(packages, conf_dir):
    """A fresh ovos-core with these packages in its skills.list."""
    sh(CT, "rm", "-f", "store_test_core")
    Path(conf_dir, "skills.list").write_text("".join(f"{p}\n" for p in packages))
    sh(CT, "run", "-d", "--name", "store_test_core", "--network", "host",
       "-v", f"{conf_dir}:/home/ovos/.config/mycroft:z", CORE_IMAGE, check=True)


def core_running() -> bool:
    r = sh(CT, "inspect", "-f", "{{.State.Running}}", "store_test_core")
    return r.stdout.strip() == "true"


def core_log() -> list:
    r = sh(CT, "logs", "store_test_core")
    return (r.stdout + r.stderr).splitlines()


def why(lines, fallback):
    """The line that says what went wrong, without OVOS' log prefix."""
    lines = [re.sub(r"^\S+ \S+ - \S+ - \S+ - [A-Z]+ - ", "", l).strip() for l in lines]
    for pat in (r"^error: ", r"^ERROR: ", r"No solution found", r"Because ", r"\w+Error: ", r"\w+Exception: "):
        hit = [l for l in lines if re.search(pat, l)]
        if hit:
            return hit[-1][:300]
    return fallback


# ------------------------------------------------------------ the bus
class Bus:
    """A small listener on ovos-core's bus (ovos-bus-client)."""

    def __init__(self):
        from ovos_bus_client import MessageBusClient
        self.client = MessageBusClient(host="127.0.0.1", port=8181)
        self.client.run_in_thread()
        self.client.connected_event.wait(60)
        self.seen = []
        self.lock = threading.Lock()
        self.client.on("message", self._any)

    def _any(self, raw):
        try:
            m = json.loads(raw)
        except Exception:
            return
        with self.lock:
            self.seen.append(m)

    def mark(self) -> int:
        with self.lock:
            return len(self.seen)

    def since(self, mark):
        with self.lock:
            return self.seen[mark:]

    def emit(self, type_, data=None, context=None):
        from ovos_bus_client.message import Message
        self.client.emit(Message(type_, data or {}, context or {}))

    def skills(self, timeout=10) -> set:
        """The skill ids ovos-core has loaded."""
        from ovos_bus_client.message import Message
        r = self.client.wait_for_response(Message("skillmanager.list"), "mycroft.skills.list", timeout)
        return set((r.data or {}).keys()) if r else set()


def wait_loaded(bus, baseline, deadline):
    """The skill ids ovos-core loaded beyond baseline, once it has started and
    its list has settled; None if the container stopped (the install failed),
    or the last list seen if the deadline came first."""
    last, steady, new = None, 0, set()
    while time.time() < deadline:
        time.sleep(5)
        if not core_running():
            return None
        if not any("Starting ovos-core" in l for l in core_log()):
            continue                       # still installing
        now = bus.skills()
        new = now - baseline
        steady = steady + 1 if now and now == last else 0
        if steady >= 3:
            return new
        last = now
    return new


def showed(bus, mark, skill_ids) -> bool:
    """Whether one of skill_ids put something on the screen since mark (#14)."""
    for m in bus.since(mark):
        data, ctx = m.get("data") or {}, m.get("context") or {}
        if m.get("type") in ("gui.page.show", "gui.value.set") and \
                {data.get("__from"), ctx.get("skill_id")} & set(skill_ids):
            return True
    return False


def ask(bus, utterance, skill_ids, wait=25):
    """Whether one of skill_ids handled or spoke for this utterance."""
    # as speech-to-text gives it: lower case, no punctuation ("Tell me your IP
    # address?" does not match where "tell me your ip address" does)
    utterance = re.sub(r"[?!.,;:\"]", "", utterance).lower().strip()
    mark = bus.mark()
    bus.emit("recognizer_loop:utterance", {"utterances": [utterance], "lang": "en-US"},
             {"source": "store-test", "destination": ["skills"]})
    end = time.time() + wait
    while time.time() < end:
        time.sleep(0.5)
        for m in bus.since(mark):
            data, ctx = m.get("data") or {}, m.get("context") or {}
            ids = {ctx.get("skill_id"), data.get("skill_id"), (data.get("meta") or {}).get("skill")}
            if m.get("type") in ("ovos.intent.matched", "ovos.intent.handler.start", "speak") \
                    and ids & set(skill_ids):
                return True
            if m.get("type") == "complete_intent_failure":
                return False
    return False


# ------------------------------------------------------------ plugins
PLUGIN_GROUPS = {"tts": "opm.tts", "stt": "opm.stt", "translate": "opm.lang.translate",
                 "lang_detect": "opm.lang.detect", "solver": "opm.solver.question",
                 "pipeline": "opm.pipeline", "media_provider": "opm.media.provider",
                 # only loaded (the PLUGIN_CHECK's last branch): what they do
                 # needs a house, a calendar, the panel or a conversation
                 "chat": "opm.solver.chat", "home": "opm.home", "calendar": "opm.calendar",
                 "panel_page": "opm.control_panel.page",
                 "transformer": "opm.transformer.audio,opm.transformer.dialog,opm.transformer.text,"
                                "opm.transformer.metadata,opm.transformer.intent,opm.transformer.tts",
                 "wake_word": "opm.wake_word,mycroft.plugin.wake_word", "vad": "opm.VAD,ovos.plugin.VAD",
                 "microphone": "opm.microphone", "phal": "opm.phal,opm.phal.admin",
                 "adventure": "ovos.adventure",
                 "radio_source": "ovos.radio.provider", "tv_source": "ovos.tv.provider"}

#: run inside the container: load the package's plugin and use it once
PLUGIN_CHECK = r'''
import json, resource, sys, time
from importlib.metadata import distribution
pkg, group, kind = sys.argv[1:4]
out = {}
try:
    eps = [e for e in distribution(pkg).entry_points if e.group in group.split(",")]
    if not eps:
        print(json.dumps({"status": "broken", "reason": f"installs, but registers no {kind} plugin"})); sys.exit()
    t = time.time()
    cls = eps[0].load()
    note = ""
    if kind == "tts":
        try:
            p = cls(config={"lang": "en-US"})
        except TypeError:     # older plugins
            p = cls(lang="en-US", config={})
        p.get_tts("Hello, this is a test.", "/tmp/store-test.wav")
        import os
        assert os.path.getsize("/tmp/store-test.wav") > 1000, "it made no sound"
    elif kind == "stt":
        try:
            from ovos_plugin_manager.utils.audio import AudioData
        except ImportError:
            from speech_recognition import AudioData
        p = cls(config={"lang": "en-US"})
        p.execute(AudioData(b"\0\0" * 16000, 16000, 2), language="en-US")
        note = "runs; not tried on real speech"
    elif kind == "translate":
        r = cls(config={}).translate("good morning", target="da", source="en")
        assert r, "it gave no translation"
    elif kind == "lang_detect":
        r = cls(config={}).detect("good morning everybody, how are you today")
        assert r, "it gave no language"
    elif kind == "solver":
        r = cls(config={}).spoken_answer("what is the capital of france", lang="en")
        assert r, "it gave no answer"
    elif kind == "wake_word":
        # a second of silence: it must take the audio and not wake on it
        p = cls("hey mycroft", config={})
        for _ in range(16):
            p.update(b"\0\0" * 1024)
        assert not p.found_wake_word(), "it woke up on silence"
        note = "listens, and does not wake on silence; not tried on the wake word itself"
    elif kind == "vad":
        # silence must be silence; frame sizes differ (webrtcvad 10-30 ms,
        # silero 512 samples), so the first size it takes counts
        p = cls(config={})
        said, last = None, None
        for samples in (480, 512, 1024, 1600):
            try:
                said = p.is_silence(b"\0\0" * samples)
                break
            except Exception as e:
                last = e
        if said is None:
            raise last
        assert said, "it heard speech in silence"
        note = "hears silence as silence; not tried on speech"
    elif kind == "microphone":
        note = "loads without errors; the test machine has no microphone to try"
    else:
        note = "loads without errors (this kind is only checked for loading)"
    out = {"status": "works", "reason": "", "seconds": round(time.time() - t),
           "mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024}
    if note:
        out["note"] = note
except Exception as e:
    # the error itself, on one line (a message may span lines, or be markdown)
    msg = " ".join(str(e).split()).strip("`").strip()
    out = {"status": "broken", "reason": f"does not work here: {type(e).__name__}: {msg}"[:300]}
print(json.dumps(out))
'''


#: a plugin that wants a server address, a key or a model chosen first is not
#: broken: it needs setting up, which a test cannot do for the user
SET_UP_FIRST = re.compile(r"missing from .*config|not configured|no (api[ _-]?)?key|api[ _-]?key"
                          r"|requires? (an? )?(url|host|server)|no model|model (path|file) |model_path", re.I)


def check_plugin(c):
    if c.get("api_key"):
        return {"status": "untested", "reason": "installs; needs an API key to try"}
    r = sh(CT, "exec", "store_test_core", "python", "-c", PLUGIN_CHECK,
           c["package"], PLUGIN_GROUPS[c["kind"]], c["kind"], timeout=900)
    try:
        out = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    except json.JSONDecodeError:
        out = {"status": "untested", "reason": f"test did not finish: {why(r.stderr.splitlines(), 'no result')}"}
    if out.pop("seconds", 0) > HEAVY_SECONDS or out.pop("mb", 0) > HEAVY_MB:
        out["heavy"] = True
    if out.get("status") == "broken" and SET_UP_FIRST.search(out.get("reason", "")):
        out = {"status": "untested", "reason": "needs to be set up first: "
               + out["reason"].removeprefix("does not work here: ")}
    return out


# ------------------------------------------------------------ one candidate
def test(c, bus, baseline, conf_dir):
    start_core([c["package"]], conf_dir)
    new = wait_loaded(bus, baseline, time.time() + LOAD_TIMEOUT)
    lines = core_log()
    if new is None:   # the container stopped: the install failed
        return {"status": "broken", "reason": f"does not install: {why(lines, 'ovos-core stopped')}"}
    if not any(re.search(r"Starting ovos-core", l) for l in lines):
        return {"status": "untested", "reason": "test did not finish: still installing"}
    if c["kind"] != "skill":
        return check_plugin(c)
    if not new:
        return {"status": "broken", "reason": f"installs, but does not load: {why(lines, 'no skill appeared')}"}
    if c.get("provider") or not c.get("examples"):
        return {"status": "works", "reason": "", "note": "loads without errors; it has no examples of its own"}
    # its intents are registered and trained a while after it shows up in the
    # list: ask again for a couple of minutes before giving up
    mark = bus.mark()
    for _ in range(8):
        if any(ask(bus, e, new) for e in c["examples"]):
            time.sleep(3)   # its screen comes with or right after its answer
            return {"status": "works", "reason": "", **({"screen": True} if showed(bus, mark, new) else {})}
        time.sleep(15)
    return {"status": "untested", "reason": "loads, but did not answer its own examples here"}


def main():
    candidates = json.loads(Path(sys.argv[1]).read_text())
    compat = json.loads(COMPAT.read_text()) if COMPAT.exists() else {}
    for image in (BUS_IMAGE, CORE_IMAGE):
        sh(CT, "pull", "-q", image)
    start_bus()
    time.sleep(5)
    bus = Bus()
    # ignore_cleanup_errors: ovos-core's own files in it belong to the container's user
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as conf_dir:
        os.chmod(conf_dir, 0o777)
        start_core([], conf_dir)   # what ovos-core loads on its own
        baseline = wait_loaded(bus, set(), time.time() + 300) or set()
        log(f"ovos-core on its own: {len(baseline)} skills")
        today = date.today().isoformat()
        for c in candidates:
            log(f"{c['package']} {c['version']} ({c['kind']})")
            try:
                result = test(c, bus, baseline, conf_dir)
            except Exception as e:
                result = {"status": "untested", "reason": f"test did not finish: {e}"}
            log(f"  -> {result['status']}{': ' + result['reason'] if result.get('reason') else ''}")
            compat[c["package"]] = {**result, "kind": c["kind"], "version": c["version"],
                                    "tested": today, "ran_on": RAN_ON}
            COMPAT.write_text(json.dumps(compat, indent=1, ensure_ascii=False) + "\n")  # after each
    sh(CT, "rm", "-f", "store_test_core", "store_test_bus")
    bus.client.close()


if __name__ == "__main__":
    main()
