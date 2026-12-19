// GitHub Actions renderer: jobs/<id>/{i0.img..,a.mp3,job.json} -> out/<id>.mp4
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const FONTS = path.resolve('fonts');
const run = (cmd, args) => new Promise((res, rej) => {
  const p = spawn(cmd, args); let err = '', out = '';
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
  p.on('close', c => c === 0 ? res(out) : rej(new Error(`${cmd} failed (${c}): ${err.slice(-1500)}`)));
});
const ts = s => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return `${h}:${String(m).padStart(2, '0')}:${x.toFixed(2).padStart(5, '0')}`; };
const BREAK = /[،,.؟?!؛:…]$/;

// words: [{w, s, e}] -> ASS with 2-4 word chunks, active word highlighted
function makeAss(words, { hl = '&H0047BFFF&', fontSize = 104, marginV = 380 } = {}) {
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Cap,IBM Plex Sans Arabic SemiBold,${fontSize},&H00EAF1F4&,&H00EAF1F4&,&H00000000&,&H80000000&,1,0,0,0,100,100,0,0,1,9,2,2,60,60,${marginV},1\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n`;
  const chunks = []; let cur = [];
  for (const w of words) { cur.push(w); if (cur.length >= 4 || BREAK.test(w.w)) { chunks.push(cur); cur = []; } }
  if (cur.length) chunks.push(cur);
  let ev = '';
  chunks.forEach((ch, ci) => {
    const chunkEnd = Math.max(ch[ch.length - 1].e, ch[ch.length - 1].s + 0.25);
    ch.forEach((w, i) => {
      const start = w.s, end = i + 1 < ch.length ? ch[i + 1].s : chunkEnd;
      if (end <= start) return;
      const text = ch.map((x, j) => j === i ? `{\\1c${hl}}${x.w}{\\1c&H00EAF1F4&}` : x.w).join(' ');
      ev += `Dialogue: 0,${ts(start)},${ts(end)},Cap,,0,0,0,,${text}\n`;
    });
  });
  return head + ev;
}

async function render(jobDir, outFile) {
  const job = JSON.parse(fs.readFileSync(path.join(jobDir, 'job.json'), 'utf8'));
  const words = job.words, N = job.n_images;
  const imgs = Array.from({ length: N }, (_, i) => path.join(jobDir, `i${i}.img`));
  const audio = path.join(jobDir, 'a.mp3');
  const dir = fs.mkdtempSync('/tmp/rj-');
  const D = parseFloat((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio])).trim());
  const seg = D / N + 0.0001, FPS = 30, frames = Math.ceil(seg * FPS) + 6;
  // one input per image, ken-burns alternating zoom in/out + drift
  const inputs = imgs.flatMap(f => ['-loop', '1', '-t', (seg + 0.3).toFixed(3), '-i', f]);
  const filt = imgs.map((_, i) => {
    const zin = i % 2 === 0, dx = (i % 3 - 1) * 0.04;
    const z = zin ? `min(1.0+0.0006*on,1.2)` : `max(1.2-0.0006*on,1.0)`;
    return `[${i}:v]scale=1296:2304:force_original_aspect_ratio=increase,crop=1296:2304,zoompan=z='${z}':x='iw/2-(iw/zoom/2)+${dx}*iw*on/${frames}':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${FPS},trim=duration=${seg.toFixed(3)},setpts=PTS-STARTPTS,fade=t=in:st=0:d=0.25,fade=t=out:st=${(seg - 0.25).toFixed(3)}:d=0.25[v${i}]`;
  }).join(';');
  const cat = imgs.map((_, i) => `[v${i}]`).join('') + `concat=n=${N}:v=1:a=0[bg]`;
  const ass = path.join(dir, 'c.ass'); fs.writeFileSync(ass, makeAss(words));
  const assF = ass.replace(/\\/g, '/').replace(/:/g, '\\:');
  const out = outFile; fs.mkdirSync(path.dirname(out), { recursive: true });
  await run('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-i', audio, '-filter_complex', `${filt};${cat};[bg]ass='${assF}':fontsdir='${FONTS}',vignette=PI/6,format=yuv420p[v]`,
    '-map', '[v]', '-map', `${N}:a`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-r', String(FPS), '-c:a', 'aac', '-b:a', '160k', '-t', D.toFixed(3), '-movflags', '+faststart', out]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('done', out, D.toFixed(1) + 's', fs.statSync(out).size, 'bytes');
}
await render(process.argv[2], process.argv[3]);


