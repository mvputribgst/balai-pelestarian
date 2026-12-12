import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MEDIA_DIR = path.join(ROOT, 'public', 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

/**
 * Generates genuinely playable, multi-shot animated archival MP4 videos with
 * real H.264 video (1s keyframes + faststart for instant seeking/Range streaming)
 * and gentle pentatonic/ambient AAC audio tracks for all 14 Balai Pelestarian records.
 */
const REEL_SPECS = [
  {
    id: 'vid-gamelan-1984',
    image: 'src/assets/images/archive_gamelan_pendopo_1796219919806.jpg',
    width: 854,
    height: 480,
    style: 'pelog',
    grade: 'eq=contrast=1.03:saturation=1.02',
    mirror: false,
  },
  {
    id: 'vid-tenun-1996',
    image: 'src/assets/images/archive_tenun_sumba_1796219921190.jpg',
    width: 854,
    height: 480,
    style: 'wastra',
    grade: 'eq=contrast=1.04:saturation=1.05',
    mirror: false,
  },
  {
    id: 'vid-wayang-1979',
    image: 'src/assets/images/archive_wayang_kulit_1796219922444.jpg',
    width: 854,
    height: 480,
    style: 'slendro',
    grade: 'eq=contrast=1.06:brightness=-0.01:saturation=1.04',
    mirror: false,
  },
  {
    id: 'vid-subak-2004',
    image: 'src/assets/images/archive_subak_bali_1796219923337.jpg',
    width: 854,
    height: 480,
    style: 'water',
    grade: 'eq=contrast=1.03:saturation=1.08',
    mirror: false,
  },
  {
    id: 'vid-phinisi-2011',
    image: 'src/assets/images/archive_phinisi_makassar_1796219923237.jpg',
    width: 854,
    height: 480,
    style: 'maritime',
    grade: 'eq=contrast=1.04:saturation=1.04',
    mirror: false,
  },
  {
    id: 'vid-saman-2016',
    image: 'src/assets/images/archive_tari_saman_1796219925854.jpg',
    width: 854,
    height: 480,
    style: 'rhythm',
    grade: 'eq=contrast=1.05:saturation=1.06',
    mirror: false,
  },
  {
    id: 'vid-arsip-cirebon-1988',
    image: 'src/assets/images/archive_topeng_cirebon_1796357115972.jpg',
    width: 854,
    height: 480,
    style: 'pelog',
    grade: 'eq=contrast=1.05:saturation=1.03',
    mirror: false,
  },
  {
    id: 'vid-arsip-toraja-1993',
    image: 'src/assets/images/archive_tongkonan_toraja_1796357116992.jpg',
    width: 854,
    height: 480,
    style: 'highland',
    grade: 'eq=contrast=1.04:saturation=1.02',
    mirror: false,
  },
  {
    id: 'vid-legong-vertikal-1998',
    image: 'src/assets/images/archival_legong_vertical_1796303621394.jpg',
    width: 480,
    height: 854,
    style: 'balinese',
    grade: 'eq=contrast=1.05:saturation=1.06',
    mirror: false,
  },
  {
    id: 'vid-batik-solo-vertikal-2022',
    image: 'src/assets/images/archival_batik_vertical_1796303619826.jpg',
    width: 480,
    height: 854,
    style: 'wastra',
    grade: 'eq=contrast=1.04:saturation=1.05',
    mirror: false,
  },
  {
    id: 'vid-karawitan-imogiri-1991',
    image: 'src/assets/images/archive_gamelan_pendopo_1796219919806.jpg',
    width: 854,
    height: 480,
    style: 'slendro',
    grade: 'eq=contrast=1.08:saturation=0.78:brightness=0.02',
    mirror: true,
  },
  {
    id: 'vid-gamelan-1984-salinan-wm',
    image: 'src/assets/images/archive_gamelan_pendopo_1796219919806.jpg',
    width: 640,
    height: 360,
    style: 'pelog',
    grade: 'eq=contrast=0.95:saturation=0.84',
    watermark: true,
    mirror: false,
  },
  {
    id: 'vid-phinisi-2011-salinan-crop',
    image: 'src/assets/images/archive_phinisi_makassar_1796219923237.jpg',
    width: 768,
    height: 432,
    style: 'maritime',
    grade: 'crop=iw*0.88:ih*0.88,eq=contrast=1.02:saturation=0.92',
    mirror: false,
  },
  {
    id: 'vid-tenun-1996-salinan-avi',
    image: 'src/assets/images/archive_tenun_sumba_1796219921190.jpg',
    width: 640,
    height: 360,
    style: 'wastra',
    grade: 'eq=contrast=0.96:saturation=0.82',
    mirror: false,
  },
];

function buildAudioExpr(style) {
  // Warm, low-volume meditative cultural harmonic textures (never harsh or loud)
  switch (style) {
    case 'pelog':
      return '0.07*sin(2*PI*220*t)*exp(-mod(t,2.5)*1.1)+0.05*sin(2*PI*293.66*t)*exp(-mod(t+0.8,2.5)*1.3)+0.04*sin(2*PI*349.23*t)*exp(-mod(t+1.6,2.5)*1.5)+0.03*sin(2*PI*110*t)';
    case 'slendro':
      return '0.07*sin(2*PI*196*t)*exp(-mod(t,3.0)*0.9)+0.05*sin(2*PI*261.63*t)*exp(-mod(t+1.0,3.0)*1.2)+0.04*sin(2*PI*329.63*t)*exp(-mod(t+2.0,3.0)*1.3)+0.03*sin(2*PI*98*t)';
    case 'balinese':
      return '0.06*sin(2*PI*261.63*t)*exp(-mod(t,1.25)*1.8)+0.05*sin(2*PI*392*t)*exp(-mod(t+0.4,1.25)*2.0)+0.04*sin(2*PI*523.25*t)*exp(-mod(t+0.8,1.25)*2.2)+0.03*sin(2*PI*130.81*t)';
    case 'rhythm':
      return '0.07*sin(2*PI*146.83*t)*exp(-mod(t,0.75)*3.2)+0.05*sin(2*PI*220*t)*exp(-mod(t+0.375,0.75)*3.5)+0.04*sin(2*PI*293.66*t)*exp(-mod(t,1.5)*2.2)';
    case 'water':
      return '0.05*sin(2*PI*174.61*t)*(0.6+0.4*sin(2*PI*0.25*t))+0.04*sin(2*PI*261.63*t)*(0.5+0.5*cos(2*PI*0.18*t))+0.03*sin(2*PI*349.23*t)*exp(-mod(t,4.0)*0.8)';
    case 'maritime':
      return '0.06*sin(2*PI*130.81*t)*(0.6+0.4*sin(2*PI*0.2*t))+0.04*sin(2*PI*196*t)*exp(-mod(t,3.2)*1.0)+0.03*sin(2*PI*246.94*t)*exp(-mod(t+1.6,3.2)*1.2)';
    case 'highland':
      return '0.06*sin(2*PI*164.81*t)*(0.65+0.35*sin(2*PI*0.22*t))+0.045*sin(2*PI*246.94*t)*exp(-mod(t,3.5)*0.9)+0.035*sin(2*PI*329.63*t)*exp(-mod(t+1.7,3.5)*1.1)';
    case 'wastra':
    default:
      return '0.06*sin(2*PI*196*t)*(0.65+0.35*sin(2*PI*0.3*t))+0.045*sin(2*PI*293.66*t)*exp(-mod(t,2.8)*1.1)+0.035*sin(2*PI*392*t)*exp(-mod(t+1.4,2.8)*1.4)';
  }
}

function generateReel(spec) {
  return new Promise((resolve, reject) => {
    const inputPath = path.join(ROOT, spec.image);
    const outPath = path.join(MEDIA_DIR, `${spec.id}.mp4`);

    if (!fs.existsSync(inputPath)) {
      reject(new Error(`Source image missing: ${inputPath}`));
      return;
    }

    const w = spec.width;
    const h = spec.height;
    const fps = 24;
    const workW = Math.round(w * 1.35);
    const workH = Math.round(h * 1.35);

    const flipStep = spec.mirror ? 'hflip,' : '';
    const basePrepare = `${flipStep}${spec.grade},scale=${workW}:${workH}:force_original_aspect_ratio=increase,crop=${workW}:${workH},setsar=1`;

    // 4 distinct 5.5s shots crossfaded by 0.5s -> total 20.5s playable reel
    // Each shot frames a distinctly different region & motion trajectory so playback and all 8 storyboard frames visibly evolve.
    const shot1 = `zoompan=z='1.02+0.0014*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=132:s=${w}x${h}:fps=${fps}`;
    const shot2 = `zoompan=z='1.38':x='(iw-iw/zoom)*(0.08+0.55*on/132)':y='(ih-ih/zoom)*0.32':d=132:s=${w}x${h}:fps=${fps}`;
    const shot3 = `zoompan=z='1.48-0.0008*on':x='(iw-iw/zoom)*(0.88-0.42*on/132)':y='(ih-ih/zoom)*(0.62-0.24*on/132)':d=132:s=${w}x${h}:fps=${fps},eq=brightness=0.02:saturation=1.08`;
    const shot4 = `zoompan=z='1.24-0.0016*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=132:s=${w}x${h}:fps=${fps}`;

    const watermarkStep = spec.watermark
      ? `,drawbox=x=iw-118:y=14:w=104:h=24:color=black@0.55:t=fill,drawbox=x=iw-114:y=18:w=96:h=16:color=white@0.28:t=1`
      : '';

    const filterComplex = [
      `[0:v]${basePrepare},split=4[b1][b2][b3][b4]`,
      `[b1]${shot1},format=yuv420p[s1]`,
      `[b2]${shot2},format=yuv420p[s2]`,
      `[b3]${shot3},format=yuv420p[s3]`,
      `[b4]${shot4},format=yuv420p[s4]`,
      `[s1][s2]xfade=transition=fade:duration=0.5:offset=5.0[x1]`,
      `[x1][s3]xfade=transition=fade:duration=0.5:offset=10.0[x2]`,
      `[x2][s4]xfade=transition=fade:duration=0.5:offset=15.0${watermarkStep},format=yuv420p[vout]`,
      `[1:a]afade=t=in:st=0:d=1.0,afade=t=out:st=19.0:d=1.5[aout]`,
    ].join(';');

    const audioExpr = buildAudioExpr(spec.style);

    const args = [
      '-y',
      '-i', inputPath,
      '-f', 'lavfi',
      '-t', '20.5',
      '-i', `aevalsrc='${audioExpr}|${audioExpr}':s=44100:d=20.5`,
      '-filter_complex', filterComplex,
      '-map', '[vout]',
      '-map', '[aout]',
      '-c:v', 'libx264',
      '-profile:v', 'main',
      '-level', '3.1',
      '-pix_fmt', 'yuv420p',
      '-preset', 'superfast',
      '-crf', '25',
      '-g', '24',
      '-keyint_min', '24',
      '-c:a', 'aac',
      '-b:a', '96k',
      '-ar', '44100',
      '-ac', '2',
      '-movflags', '+faststart',
      '-shortest',
      outPath,
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) {
        const sizeKb = Math.round(fs.statSync(outPath).size / 1024);
        console.log(`✓ ${spec.id}.mp4 (${w}x${h}, ${sizeKb} KB)`);
        resolve(outPath);
      } else {
        reject(new Error(`ffmpeg failed for ${spec.id} (code ${code}):\n${stderr.slice(-600)}`));
      }
    });
  });
}

async function main() {
  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < REEL_SPECS.length) {
      const idx = cursor++;
      await generateReel(REEL_SPECS[idx]);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  console.log(`\nGenerated ${REEL_SPECS.length} playable archival MP4 reels in ${MEDIA_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
