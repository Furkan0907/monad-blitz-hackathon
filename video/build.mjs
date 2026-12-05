// Assembles the 90 s demo video: slides + screen recordings + Turkish TTS + burned-in subtitles.
// Usage: node build.mjs   (needs audio/*.wav, slides/*.png, rec-amm/, rec-shield/)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const AUDIO = process.env.AUDIO ?? "audio"; // e.g. AUDIO=audio-neural
const OUT = process.env.OUT ?? "sandvic-kalkani-demo.mp4";
const FF = process.env.FFMPEG ?? "C:/Users/Furkan/AppData/Local/Programs/Python/Python313/ffmpeg-7.1.1-full_build/bin/ffmpeg.exe";
const PROBE = FF.replace(/ffmpeg\.exe$/, "ffprobe.exe");
const run = (args, cwd = here) => {
  const r = spawnSync(FF, ["-y", "-hide_banner", "-loglevel", "error", ...args], { cwd, stdio: "inherit" });
  if (r.status !== 0) throw new Error("ffmpeg failed: " + args.join(" "));
};
const dur = (f) => Number(spawnSync(PROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { cwd: here }).stdout.toString().trim());

// 1) screen recordings → constant 30 fps clips
for (const n of ["amm", "shield"]) {
  run(["-f", "concat", "-safe", "0", "-i", "frames.txt", "-vf", "fps=30,scale=1280:720,format=yuv420p", "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", `../${n}_raw.mp4`], path.join(here, `rec-${n}`));
}

// 2) timeline (seconds)
const SEG = { s1: 30.0, s2: 24.0, s3: 23.6, s4: 12.4 };
const start = { s1: 0, s2: SEG.s1, s3: SEG.s1 + SEG.s2, s4: SEG.s1 + SEG.s2 + SEG.s3 };
const voiceAt = { s1: 0.5, s2: 0.2, s3: 0.3, s4: 0.05 };
const total = start.s4 + SEG.s4;

// 3) subtitles: split each narration into sentences, time them by character share
const script = JSON.parse(fs.readFileSync(path.join(here, "script.json"), "utf8"));
const ts = (t) => {
  const ms = Math.round(t * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
let srt = [];
let k = 1;
for (const s of script) {
  const len = dur(`${AUDIO}/${s.id}.wav`);
  const parts = s.text.match(/[^.:!?]+[.:!?]+/g).map((x) => x.trim());
  const chars = parts.reduce((a, b) => a + b.length, 0);
  let t = start[s.id] + voiceAt[s.id];
  for (const p of parts) {
    const d = (p.length / chars) * len;
    srt.push(`${k++}\n${ts(t)} --> ${ts(t + d - 0.05)}\n${p}\n`);
    t += d;
  }
}
fs.writeFileSync(path.join(here, "subs.srt"), srt.join("\n"));

// 4) one filter graph
const BG = "0x0d0b14";
const inputs = [
  ["-loop", "1", "-t", "4.5", "-i", "../assets/cover.png"], // 0
  ["-loop", "1", "-t", "19.5", "-i", "slides/problem.png"], // 1
  ["-loop", "1", "-t", "6", "-i", "slides/solution.png"], // 2
  ["-i", "amm_raw.mp4"], // 3
  ["-i", "shield_raw.mp4"], // 4
  ["-loop", "1", "-t", "7", "-i", "slides/closing.png"], // 5
  ["-loop", "1", "-t", String(SEG.s4 - 7), "-i", "slides/outro.png"], // 6
  ["-i", `${AUDIO}/s1.wav`], // 7
  ["-i", `${AUDIO}/s2.wav`], // 8
  ["-i", `${AUDIO}/s3.wav`], // 9
  ["-i", `${AUDIO}/s4.wav`], // 10
].flat();
const norm = "fps=30,format=yuv420p,setsar=1";
const fc = [
  `[0:v]scale=1200:630,pad=1280:720:40:45:color=${BG},${norm},fade=in:st=0:d=0.6[c0]`,
  `[1:v]scale=1280:720,${norm},fade=in:st=0:d=0.4[c1]`,
  `[2:v]scale=1280:720,${norm},fade=in:st=0:d=0.4,fade=out:st=5.6:d=0.4[c2]`,
  `[3:v]${norm},tpad=stop_mode=clone:stop_duration=30,trim=0:${SEG.s2},setpts=PTS-STARTPTS,fade=in:st=0:d=0.4[c3]`,
  // shield: real time until orders are placed, fast-forward the wait for the round to close, real time for the result
  `[4:v]${norm},tpad=stop_mode=clone:stop_duration=20,split=3[a][b][c]`,
  `[a]trim=0:7,setpts=PTS-STARTPTS[a1]`,
  `[b]trim=7:24,setpts=(PTS-STARTPTS)/2.83[b1]`,
  `[c]trim=24:40,setpts=PTS-STARTPTS[c1x]`,
  `[a1][b1][c1x]concat=n=3:v=1:a=0,trim=0:${SEG.s3},setpts=PTS-STARTPTS,fps=30[c4]`,
  `[5:v]scale=1280:720,${norm},fade=in:st=0:d=0.4[c5]`,
  `[6:v]scale=1280:720,${norm},fade=in:st=0:d=0.5,fade=out:st=${SEG.s4 - 7 - 0.6}:d=0.6[c6]`,
  `[c0][c1][c2][c3][c4][c5][c6]concat=n=7:v=1:a=0,subtitles=subs.srt:force_style='FontName=Segoe UI,FontSize=13,PrimaryColour=&H00FFFFFF,BorderStyle=3,Outline=1,BackColour=&H90000000,OutlineColour=&H90000000,Shadow=0,MarginV=18'[v]`,
  ...["s1", "s2", "s3", "s4"].map((id, i) => `[${7 + i}:a]aresample=48000,adelay=${Math.round((start[id] + voiceAt[id]) * 1000)}:all=1[a${i}]`),
  `[a0][a1][a2][a3]amix=inputs=4:normalize=0,volume=1.5,alimiter=limit=0.89,apad,atrim=0:${total}[aud]`,
].join(";");

run([...inputs, "-filter_complex", fc, "-map", "[v]", "-map", "[aud]", "-t", String(total), "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", OUT]);
console.log("done:", path.join(here, OUT), dur(OUT).toFixed(1), "s");
