// Stands in for the service when config.js sets demo: true. Tones replace speech.
if (window.VOICE.demo) {
  const ago = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();
  const tone = (seconds, hz) => {
    const rate = 12000, s = new Float32Array(seconds * rate);
    for (let i = 0; i < s.length; i++) { const t = i / rate, beat = t % 0.5; s[i] = 0.3 * Math.exp(-6 * beat) * Math.sin(2 * Math.PI * hz * [1, 1.25, 1.5, 1.25][Math.floor(t / 0.5) % 4] * t); }
    return URL.createObjectURL(window.toWav(s, rate));
  };
  const made = {};
  const item = (o, seconds, hz) => Object.defineProperty(o, "url", { enumerable: true, get: () => (made[o.id] ??= tone(seconds, hz)) });
  const voice = (id, name, description, hz) => item({ id, name, language: "English", source: { type: "designed", description } }, 4, hz);
  const recording = (id, title, who, seconds, hours) => item({ id, title, voice: who, seconds, createdAt: ago(hours) }, seconds, 260);
  let n = 0;
  const jobs = {};
  const store = {
    voices: [voice("v1", "Calm Storyteller", "Woman in her forties, soft Irish accent, warm and unhurried", 330), voice("v2", "Test Narrator", "Gravelly British man in his sixties, slow, warm and low", 165)],
    audio: [recording("a1", "Morning train", "Calm Storyteller", 11.5, 1), recording("a2", "Hi I am Claude", "Test Narrator", 1.3, 2), recording("a3", "Podcast intro", "Test Narrator", 18, 27)],
  };
  window.demoCall = async (method, path, body) => {
    await new Promise((r) => setTimeout(r, 150));
    const [kind, id] = path.split("/");
    if (method === "DELETE") { store[kind] = store[kind].filter((x) => x.id !== id); return {}; }
    if (kind === "status") return { checkedAt: new Date().toISOString(), storage: true, gateway: { ok: true, code: 404, ms: 410 }, sites: [{ url: "https://example.com", ok: true, code: 200, ms: 320 }] };
    if (kind === "jobs") {
      const job = jobs[id];
      if (Date.now() - job.at < 3500) return { state: "running" };
      if (!store[job.kind].includes(job.item)) store[job.kind].unshift(job.item);
      return { state: "done", id, seconds: job.seconds, url: job.item.url };
    }
    if (method === "GET") return [...store[kind]];
    const key = `new${++n}`;
    if (kind === "recorded") { const v = voice(key, body.get("name"), "", 280); v.source = { type: "recorded" }; store.voices.unshift(v); return v; }
    const seconds = kind === "speech" ? Math.max(2, Math.round(body.script.length / 15)) : 4;
    jobs[key] = kind === "speech"
      ? { at: Date.now(), kind: "audio", seconds, item: recording(key, body.title, store.voices.find((v) => v.id === body.voice_id).name, seconds, 0) }
      : { at: Date.now(), kind: "voices", seconds, item: voice(key, body.name, body.description, 300) };
    return { job: key };
  };
}
