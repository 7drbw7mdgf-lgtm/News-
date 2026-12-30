"use strict";
{
const $ = (id) => document.getElementById(id);
const TAGS = ["laugh", "chuckle", "sigh", "gasp", "clear throat", "cough", "groan", "sniff", "shush"];
const LANGUAGES = ["English", "Chinese", "Japanese", "Korean", "German", "French", "Russian", "Portuguese", "Spanish", "Italian"];
const VIEWS = ["speak", "voices", "library", "status"];
const MAX_LINES = 30;
const DEMO = Boolean(window.VOICE.demo);

// Storage can be missing or refuse, so nothing depends on it.
const keep = {
  get: (box, key) => { try { return JSON.parse(box()[key] ?? "null"); } catch { return null; } },
  set: (box, key, value) => { try { value === null ? box().removeItem(key) : box().setItem(key, JSON.stringify(value)); } catch {} },
};
const session = () => sessionStorage, local = () => localStorage;

const ICONS = {
  play: "M8 5l11 7-11 7z", pause: "M8 5v14M16 5v14", bin: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  save: "M12 4v11M7 11l5 5 5-5M5 20h14", link: "M10 14l4-4M9 7l2-2a4 4 0 016 6l-2 2M15 17l-2 2a4 4 0 01-6-6l2-2", speak: "M4 6h16M4 11h16M4 16h9",
};
/** Builds an element. Text goes in as text, never as markup. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null));
  return node;
}
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}
const button = (name, label, onclick) => { const b = el("button", { type: "button", className: "icon", title: label, onclick }, icon(name)); b.ariaLabel = label; return b; };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const when = (iso) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ---- The service
let token = DEMO ? "demo" : keep.get(session, "voice-token");
let voices = [], recordings = [], jobs = keep.get(local, "voice-jobs") ?? [];

async function call(method, path, body) {
  if (DEMO) return window.demoCall(method, path, body);
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) { headers["Content-Type"] = "application/json"; body = JSON.stringify(body); }
  let response;
  try { response = await fetch(`${window.VOICE.api}/api/${path}`, { method, headers, body }); }
  catch { throw new Error("Could not reach the voice service. Check your connection, and that this address is in DASHBOARD_ORIGINS."); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { signOut("Your sign-in ran out. Sign in again."); }
  if (!response.ok) throw Object.assign(new Error(data.error ?? `The service answered ${response.status}.`), { status: response.status });
  return data;
}

function say(form, text, bad = false) {
  const line = form.querySelector(".say");
  line.textContent = text; line.classList.toggle("bad", bad);
}
/** Runs a form's work once at a time, and shows what went wrong beside its button. */
function submit(id, work) {
  const form = $(id);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const main = form.querySelector(".main");
    main.disabled = true; say(form, "");
    try { await work(form); } catch (error) { say(form, error.message, true); }
    main.disabled = false;
  };
}

// ---- Sign-in and navigation
function signOut(message = "") {
  token = null; keep.set(session, "voice-token", null);
  audio.pause(); $("player").hidden = true;
  show(); say($("login"), message);
}
$("signout").onclick = () => signOut();
submit("login", async () => {
  token = (await call("POST", "login", { passphrase: $("passphrase").value })).token;
  keep.set(session, "voice-token", token);
  $("passphrase").value = "";
  await enter();
});

function show() {
  const wanted = location.hash.slice(1);
  const view = !token ? "login" : VIEWS.includes(wanted) ? wanted : "speak";
  for (const name of ["login", ...VIEWS]) $(`view-${name}`).hidden = name !== view;
  document.querySelector("nav").hidden = !token;
  $("signout").hidden = !token || DEMO;
  for (const link of document.querySelectorAll("nav a")) {
    link.hash === `#${view}` ? link.setAttribute("aria-current", "page") : link.removeAttribute("aria-current");
  }
  if (view === "status") check();
  if (view === "library") loadAudio();
}
addEventListener("hashchange", () => { show(); scrollTo(0, 0); });

async function enter() {
  show();
  await Promise.all([loadVoices(), loadAudio()]);
  drawJobs(); poll();
}

// ---- Player
const audio = $("audio");
let playing = null;
function play(item, title) {
  if (playing === item.id) return audio.paused ? audio.play() : audio.pause();
  playing = item.id;
  $("player").hidden = false; $("ptitle").textContent = title; $("seek").value = 0; $("ptime").textContent = "";
  audio.src = item.url;
  audio.play().catch((error) => { if (error.name !== "AbortError") $("ptime").textContent = "Could not play"; });
}
function drawPlaying() {
  const on = !audio.paused;
  $("toggle").replaceChildren(icon(on ? "pause" : "play")); $("toggle").ariaLabel = on ? "Pause" : "Play";
  for (const b of document.querySelectorAll("[data-id]")) b.replaceChildren(icon(on && b.dataset.id === playing ? "pause" : "play"));
}
audio.onplay = audio.onpause = drawPlaying;
audio.ontimeupdate = () => {
  if (!audio.duration) return;
  $("seek").value = (audio.currentTime / audio.duration) * 1000;
  $("ptime").textContent = `${clock(audio.currentTime)} / ${clock(audio.duration)}`;
};
$("seek").oninput = () => { if (audio.duration) audio.currentTime = ($("seek").value / 1000) * audio.duration; };
$("toggle").onclick = () => (audio.paused ? audio.play() : audio.pause());
function playButton(item, title) {
  const b = button(playing === item.id && !audio.paused ? "pause" : "play", `Play ${title}`, () => play(item, title));
  b.dataset.id = item.id;
  return b;
}

// ---- Deleting
function confirmDelete(name, detail) {
  const box = $("confirm");
  box.querySelector("h2").textContent = `Delete "${name}"?`;
  box.querySelector("p").textContent = detail;
  box.returnValue = "no"; box.showModal();
  return new Promise((done) => { box.onclose = () => done(box.returnValue === "yes"); });
}
async function remove(kind, item, name, detail, reload) {
  if (!(await confirmDelete(name, detail))) return;
  try { await call("DELETE", `${kind}/${item.id}`); } catch (error) { if (error.status !== 404) return trouble(kind, error); }
  if (playing === item.id) { audio.pause(); $("player").hidden = true; playing = null; }
  await reload();
}
const trouble = (kind, error) =>
  $(kind === "voices" ? "voicelist" : "audiolist").prepend(el("li", { className: "bad" }, error.message));
const empty = (text) => el("li", { className: "empty" }, text);

// ---- Voices
async function loadVoices(select) {
  try { voices = await call("GET", "voices"); } catch (error) { return token && trouble("voices", error); }
  const chosen = select ?? ($("voice").value || keep.get(local, "voice-choice"));
  $("voice").replaceChildren(...voices.map((v) => el("option", { value: v.id }, v.language === "English" ? v.name : `${v.name} (${v.language})`)));
  if (voices.some((v) => v.id === chosen)) $("voice").value = chosen;
  $("voicelist").replaceChildren(...(voices.length ? voices.map((v) =>
    el("li", {}, playButton(v, v.name),
      el("div", { className: "what" }, el("strong", {}, v.name),
        el("span", {}, `${v.language}. ${v.source.type === "designed" ? v.source.description : "Cloned from a recording, with permission confirmed"}`)),
      el("div", { className: "acts" },
        button("speak", `Write a script for ${v.name}`, () => { $("voice").value = v.id; count(); location.hash = "speak"; }),
        button("bin", `Delete ${v.name}`, () => remove("voices", v, v.name, "The voice is removed for good. Recordings you made with it stay.", loadVoices)))))
    : [empty("No voices yet. Design or clone one below.")]));
  $("hear").disabled = !voices.length;
  count();
}
const voice = () => voices.find((v) => v.id === $("voice").value);
$("voice").onchange = () => { keep.set(local, "voice-choice", $("voice").value); count(); };
$("hear").append(icon("play"));
$("hear").onclick = () => voice() && play(voice(), voice().name);

for (const select of document.querySelectorAll(".languages")) select.append(...LANGUAGES.map((l) => el("option", {}, l)));
$("dlang").onchange = () => { const other = $("dlang").value !== "English"; $("dsamplebox").hidden = !other; $("dsample").required = other; };
submit("design", async (form) => {
  const name = $("dname").value.trim();
  const body = { name, description: $("ddesc").value, language: $("dlang").value };
  if (body.language !== "English") body.sample_text = $("dsample").value;
  addJob((await call("POST", "voices", body)).job, name, "voice");
  form.reset(); $("dlang").onchange();
  say(form, `Creating "${name}". It appears in the list when it is ready.`);
});

// ---- Cloning
let wav = null, recorder = null, timer = 0;
// Converts anything this browser can play to 24 kHz mono, so the server never decodes audio.
async function convert(blob) {
  const RATE = 24000, context = new AudioContext();
  let source;
  try { source = await context.decodeAudioData(await blob.arrayBuffer()); }
  catch { throw new Error("This browser cannot read that file."); }
  finally { context.close(); }
  if (source.duration < 6) throw new Error(`That is only ${source.duration.toFixed(1)} seconds. Use at least 6.`);
  if (source.duration > 30.5) throw new Error(`That is ${Math.round(source.duration)} seconds. Trim it to 30 or less.`);
  const offline = new OfflineAudioContext(1, Math.floor(source.duration * RATE), RATE), node = offline.createBufferSource();
  node.buffer = source; node.connect(offline.destination); node.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  const peak = samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
  if (peak < 0.01) throw new Error("That recording is silent.");
  return window.toWav(samples.map((s) => (s * 0.89) / peak), RATE);
}
window.toWav = (samples, rate) => {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return new Blob([view], { type: "audio/wav" });
};
async function use(blob) {
  wav = null; $("cpreview").hidden = true; say($("clone"), "Preparing the audio.");
  try {
    wav = await convert(blob);
    $("cpreview").src = URL.createObjectURL(wav); $("cpreview").hidden = false;
    say($("clone"), "Ready. Play it back to check, then save.");
  } catch (error) { say($("clone"), error.message, true); }
}
$("cfile").onchange = () => $("cfile").files[0] && use($("cfile").files[0]);
$("record").onclick = async () => {
  if (recorder) return recorder.stop();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return say($("clone"), "The microphone is not available. Allow access, or choose a file.", true); }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (event) => chunks.push(event.data);
  recorder.onstop = () => {
    clearTimeout(timer); stream.getTracks().forEach((track) => track.stop());
    const type = recorder.mimeType; recorder = null; $("record").textContent = "Record again";
    use(new Blob(chunks, { type }));
  };
  recorder.start(); timer = setTimeout(() => recorder?.stop(), 30000);
  $("record").textContent = "Stop"; say($("clone"), "Recording. Read the words above aloud.");
};
submit("clone", async (form) => {
  if (!wav) throw new Error("Record the voice or choose a file first.");
  const body = new FormData(), name = $("cname").value.trim();
  body.set("name", name); body.set("language", $("clang").value); body.set("transcript", $("cwords").value);
  body.set("consent", $("consent").checked ? "yes" : ""); body.set("audio", wav, "voice.wav");
  const saved = await call("POST", "recorded", body);
  form.reset(); wav = null; $("cpreview").hidden = true; $("record").textContent = "Record";
  say(form, `Saved "${name}".`);
  await loadVoices(saved.id);
});

// ---- Speaking
document.querySelector(".tags").append(...TAGS.map((tag) => el("button", {
  type: "button", onclick: () => {
    const box = $("script"), at = box.selectionStart, before = box.value.slice(0, at);
    box.focus(); box.setRangeText(`${before && !/\s$/.test(before) ? " " : ""}[${tag}] `, at, box.selectionEnd, "end"); draft();
  } }, tag)));
/** Says how the script will be read, and what the service would refuse. */
function count() {
  const lines = $("script").value.split("\n").map((l) => l.trim()).filter(Boolean);
  const wrong = [...$("script").value.matchAll(/\[([^\]\n]*)\]/g)].map((m) => m[1]).find((t) => !TAGS.includes(t.toLowerCase()));
  const tagged = lines.filter((l) => l.includes("[")).length, style = $("style").value;
  const expressive = style === "expressive" ? lines.length : tagged, foreign = voice() && voice().language !== "English";
  const problem = wrong !== undefined ? `"[${wrong}]" is not a sound, so it would be refused. Use a sound below, or remove the brackets.`
    : lines.length > MAX_LINES ? `${lines.length} lines. The limit is ${MAX_LINES}, so split this into two recordings.`
    : tagged && style === "clean" ? "Sounds need the expressive model. Choose Auto delivery, or remove them."
    : expressive && foreign ? "Sounds and expressive delivery work in English voices only." : "";
  $("count").textContent = problem || (!lines.length ? "Up to 30 lines. Long lines count as more than one."
    : `${lines.length} ${lines.length === 1 ? "line" : "lines"}${style === "auto" && tagged ? `, ${tagged} with the expressive model` : ""}`);
  $("count").classList.toggle("bad", Boolean(problem));
}
const FIELDS = ["script", "title", "style", "gap"];
function draft() { $("gapout").textContent = `${($("gap").value / 1000).toFixed(2)} s`; keep.set(local, "voice-draft", FIELDS.map((f) => $(f).value)); count(); }
keep.get(local, "voice-draft")?.forEach((value, i) => { $(FIELDS[i]).value = value; });
if (DEMO && !$("script").value) $("script").value = "Welcome back. It's been a long week.\nWe finally fixed the printer. [chuckle]\nNow, let's get started.";
for (const f of FIELDS) $(f).oninput = draft;
submit("speak", async (form) => {
  if (!voice()) throw new Error("Create a voice first, under Voices.");
  if (!$("script").value.trim()) throw new Error("Write a script first.");
  const title = $("title").value.trim() || "Untitled";
  const body = { voice_id: voice().id, script: $("script").value, title, style: $("style").value, gap_ms: Number($("gap").value) };
  addJob((await call("POST", "speech", body)).job, title, "audio");
});

// ---- Jobs. They run on the server, so closing the page does not stop them.
function addJob(id, title, kind) { jobs.unshift({ id, title, kind, at: Date.now(), state: "running" }); saveJobs(); poll(); }
function saveJobs() {
  jobs = jobs.filter((j) => j.state === "running" || Date.now() - j.at < 3600e3).slice(0, 8);
  if (!DEMO) keep.set(local, "voice-jobs", jobs);
  drawJobs();
}
function drawJobs() {
  $("jobs").replaceChildren(...jobs.map((j) => {
    const line = j.state === "running" ? (Date.now() - j.at > 20e3 ? "Still working. The first one after a quiet spell can take a few minutes." : "Generating")
      : j.state === "failed" ? j.message : `${j.kind === "voice" ? "Voice ready" : "Ready"}, ${j.seconds.toFixed(1)} s`;
    const bars = el("div", { className: "bars" }, el("i"), el("i"), el("i"), el("i")); bars.ariaHidden = "true";
    return el("div", { className: "job" },
      j.state === "running" ? bars : j.state === "done" ? playButton(j, j.title) : null,
      el("div", { className: "what" }, el("strong", {}, j.title), el("span", { className: j.state === "failed" ? "bad" : "" }, line)),
      j.state === "done" && j.kind === "audio" ? saveLink(j) : null,
      j.state === "running" ? null : el("button", { type: "button", className: "quiet", onclick: () => { jobs = jobs.filter((x) => x !== j); saveJobs(); } }, "Dismiss"));
  }));
}
let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  while (token && jobs.some((j) => j.state === "running")) {
    await new Promise((r) => setTimeout(r, DEMO ? 1500 : 3000));
    for (const j of jobs.filter((x) => x.state === "running")) {
      try {
        const { state, message, seconds, url } = await call("GET", `jobs/${j.id}`);
        Object.assign(j, { state, message, seconds, url });
        if (state === "done") await (j.kind === "voice" ? loadVoices(j.id) : loadAudio());
      } catch (error) { if (error.status === 404) Object.assign(j, { state: "failed", message: error.message }); }
    }
    saveJobs();
  }
  polling = false;
}

// ---- Library
function saveLink(item) {
  const a = button("save", `Download ${item.title}`, () => {
    if (DEMO) return;
    el("a", { href: `${item.url}&download=1`, rel: "noreferrer" }).click();
  });
  if (DEMO) { a.disabled = true; a.title = "Downloads work on the live site"; }
  return a;
}
async function loadAudio() {
  try { recordings = await call("GET", "audio"); drawAudio(); } catch (error) { if (token) trouble("audio", error); }
}
function drawAudio() {
  const words = $("find").value.trim().toLowerCase();
  const found = recordings.filter((r) => `${r.title} ${r.voice}`.toLowerCase().includes(words));
  $("audiolist").replaceChildren(...(found.length ? found.map((r) => {
    const copy = button("link", `Copy a link to ${r.title}`, async () => {
      try { await navigator.clipboard.writeText(r.url); note.textContent = "Link copied"; } catch { note.textContent = "Could not copy the link"; }
    });
    const note = el("span", {}, `${r.voice}, ${clock(r.seconds)}, ${when(r.createdAt)}`);
    return el("li", {}, playButton(r, r.title), el("div", { className: "what" }, el("strong", {}, r.title), note),
      el("div", { className: "acts" }, copy, saveLink(r),
        button("bin", `Delete ${r.title}`, () => remove("audio", r, r.title, "The recording is removed for good, and links to it stop working.", loadAudio))));
  }) : [empty(recordings.length ? "Nothing matches that search." : "No recordings yet. Generate one under Speak.")]));
}
$("find").oninput = drawAudio;

// ---- Status
async function check() {
  $("refresh").disabled = true; $("verdict").textContent = "Checking.";
  try {
    const s = await call("GET", "status");
    const rows = [
      ["Voice service", "Answers this dashboard and Claude", true, null],
      ["Audio storage", "Holds your voices and recordings", s.storage, null],
      ["GPU gateway", "Starts the speech models when needed", s.gateway.ok, s.gateway],
      ...s.sites.map((x) => [new URL(x.url).host, "Website", x.ok, x]),
    ];
    const down = rows.filter((r) => !r[2]).length;
    $("verdict").textContent = down ? `${down} of ${rows.length} need attention` : "Everything is up";
    $("checks").replaceChildren(...rows.map(([name, what, ok, probe]) => el("li", {},
      el("div", { className: "what" }, el("strong", {}, name), el("span", {}, probe ? `${what}. ${probe.code ? `Answered ${probe.code} in ${(probe.ms / 1000).toFixed(1)} s` : "No answer"}` : what)),
      el("span", { className: ok ? "state" : "state bad" }, ok ? "Up" : "Problem"))));
    $("checked").textContent = `Checked ${when(s.checkedAt)}, from Cloudflare.`;
  } catch (error) { $("verdict").textContent = error.message; $("checks").replaceChildren(); }
  $("refresh").disabled = false;
}
$("refresh").onclick = check;

$("demo").hidden = !DEMO;
drawPlaying(); draft();
if (token) enter(); else show();
}
