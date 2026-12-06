const fs = require('fs');
const path = require('path');
const db = require('./db');

const RATIO_DIMS = {
  '9:16': { width: 720, height: 1280 },
  '4:5': { width: 900, height: 1125 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1280, height: 720 },
  '21:9': { width: 1680, height: 720 },
  '4:3': { width: 1200, height: 900 }
};

async function seed() {
  await db.init();

  const videosDir = path.join(__dirname, 'uploads', 'videos');
  const thumbnailsDir = path.join(__dirname, 'uploads', 'thumbnails');
  fs.mkdirSync(videosDir, { recursive: true });
  fs.mkdirSync(thumbnailsDir, { recursive: true });

  function createSampleMp4(filename) {
    const filePath = path.join(videosDir, filename);
    if (!fs.existsSync(filePath)) {
      const buffer = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
        0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
        0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
        0x00, 0x00, 0x00, 0x08, 0x66, 0x72, 0x65, 0x65
      ]);
      fs.writeFileSync(filePath, buffer);
    }
  }

  function createSampleThumb(filename, title, category, aspectRatio, accentColor = '#3b82f6') {
    const filePath = path.join(thumbnailsDir, filename);
    const dims = RATIO_DIMS[aspectRatio] || RATIO_DIMS['16:9'];
    const cx = dims.width / 2;
    const cy = Math.round(dims.height * 0.43);
    const labelY = cy + 100;
    const titleY = labelY + 46;
    const titleSize = dims.width < 900 ? 28 : 34;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.width}" height="${dims.height}" viewBox="0 0 ${dims.width} ${dims.height}">
      <defs>
        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#141416"/>
          <stop offset="60%" stop-color="#1a1a20"/>
          <stop offset="100%" stop-color="#0e0e11"/>
        </linearGradient>
        <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${accentColor}" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="${accentColor}" stop-opacity="0.0"/>
        </linearGradient>
      </defs>
      <rect width="${dims.width}" height="${dims.height}" fill="url(#g)"/>
      <rect width="${dims.width}" height="${dims.height}" fill="url(#accent)"/>
      <g transform="translate(${cx}, ${cy})">
        <circle cx="0" cy="0" r="54" fill="#202026" stroke="#32323c" stroke-width="2"/>
        <polygon points="-10,-18 18,0 -10,18" fill="#f3f3f2"/>
      </g>
      <text x="${cx}" y="${labelY}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="18" font-weight="600" fill="#9999a0" letter-spacing="4" text-anchor="middle">${category.toUpperCase()} • ${aspectRatio}</text>
      <text x="${cx}" y="${titleY}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${titleSize}" font-weight="700" fill="#f3f3f2" text-anchor="middle">${title}</text>
    </svg>`;
    fs.writeFileSync(filePath, svg, 'utf8');
  }

  db.clearAllProjects();

  // Seed 4 Vertical Reels + 1 Landscape Showcase in Showreel (matching 4-reels + 1-landscape layout)
  const demoProjects = [
    {
      title: 'Cinematic Lifestyle Pacing Reel',
      video_label: 'Rhythmic Cut • Speed Ramps',
      description: 'Dynamic pacing with seamless whip pans, punch-ins, rhythmic audio-led beat cuts, and custom sound design built for viral social retention.',
      category: 'reels',
      aspect_ratio: '9:16',
      software: 'Premiere Pro, After Effects, DaVinci Resolve',
      duration: '0:32',
      video_filename: 'lifestyle-reel.mp4',
      thumbnail_filename: 'thumb-lifestyle.svg',
      before_video_filename: 'lifestyle-raw.mp4',
      views: 520000,
      likes: 41200,
      is_featured: 1,
      is_showreel: 1,
      display_order: 1,
      accent: '#6366f1'
    },
    {
      title: 'Founder Podcast Hook Reel',
      video_label: 'Multi-Cam • Kinetic Captions',
      description: 'Engaging narrative cut isolating a high-intensity debate moment. Featuring bespoke typography kinetic motion, speaker color grade, and multi-cam sync.',
      category: 'podcast',
      aspect_ratio: '9:16',
      software: 'Premiere Pro, Audition',
      duration: '0:58',
      video_filename: 'podcast-hook.mp4',
      thumbnail_filename: 'thumb-podcast.svg',
      before_video_filename: null,
      views: 310000,
      likes: 24800,
      is_featured: 1,
      is_showreel: 1,
      display_order: 2,
      accent: '#ec4899'
    },
    {
      title: 'High-Retention Motion Breakdown',
      video_label: '3D Tracking • Sound Design',
      description: 'Fast-paced short-form storytelling combining 3D camera tracking, kinetic overlays, and custom SFX layering.',
      category: 'reels',
      aspect_ratio: '9:16',
      software: 'After Effects, Premiere Pro',
      duration: '0:27',
      video_filename: 'retention-reel.mp4',
      thumbnail_filename: 'thumb-retention.svg',
      before_video_filename: null,
      views: 415000,
      likes: 33900,
      is_featured: 0,
      is_showreel: 1,
      display_order: 3,
      accent: '#3b82f6'
    },
    {
      title: 'Studio Debate Viral Clip',
      video_label: 'Audio Mastering • Grade',
      description: 'Sharp comedic timing, subtle punch-in zooms, and clean sub-bass risers built for cross-platform short-form retention.',
      category: 'podcast',
      aspect_ratio: '9:16',
      software: 'Premiere Pro, DaVinci Resolve',
      duration: '0:44',
      video_filename: 'debate-reel.mp4',
      thumbnail_filename: 'thumb-debate.svg',
      before_video_filename: null,
      views: 278000,
      likes: 19400,
      is_featured: 0,
      is_showreel: 1,
      display_order: 4,
      accent: '#14b8a6'
    },
    {
      title: 'Futuristic Cyberpunk Mecha Composite',
      video_label: 'Widescreen Master • 3D & VFX',
      description: 'Multi-pass 3D hard-surface modeling, procedural texturing, displacement mapping, and cinematic camera tracking in dark sci-fi aesthetic.',
      category: '3d',
      aspect_ratio: '16:9',
      software: 'Blender, Cinema 4D, Octane',
      duration: '0:22',
      video_filename: 'mecha-3d.mp4',
      thumbnail_filename: 'thumb-mecha.svg',
      before_video_filename: 'mecha-wireframe.mp4',
      views: null,
      likes: null,
      is_featured: 1,
      is_showreel: 1,
      display_order: 5,
      accent: '#06b6d4'
    },
    {
      title: 'Time Dilation & Portal VFX Short',
      video_label: 'Optical Flow • Clean Plate',
      description: 'Optical flow speed mapping, planar tracking, environment matte replacement, chromatic aberration pulses, and seamless rotoscoping.',
      category: 'vfx',
      aspect_ratio: '16:9',
      software: 'After Effects, Mocha Pro',
      duration: '0:18',
      video_filename: 'portal-vfx.mp4',
      thumbnail_filename: 'thumb-vfx.svg',
      before_video_filename: 'portal-raw.mp4',
      views: null,
      likes: null,
      is_featured: 1,
      is_showreel: 0,
      display_order: 6,
      accent: '#8b5cf6'
    },
    {
      title: 'Kinetic Motion Typography Sequence',
      video_label: 'Vector Morph • SFX',
      description: 'Snappy rhythmic title design, vector morphing, secondary animation accents, and bespoke audio SFX mapping.',
      category: 'animation',
      aspect_ratio: '16:9',
      software: 'After Effects, Illustrator',
      duration: '0:15',
      video_filename: 'motion-typo.mp4',
      thumbnail_filename: 'thumb-animation.svg',
      before_video_filename: null,
      views: null,
      likes: null,
      is_featured: 1,
      is_showreel: 0,
      display_order: 7,
      accent: '#f59e0b'
    },
    {
      title: 'Analog VHS Nostalgia Visuals',
      video_label: 'Color Science • CRT',
      description: 'CRT phosphor decay simulation, glitch displacement, vintage color balance, and magnetic tape distortion design.',
      category: 'other',
      aspect_ratio: '21:9',
      software: 'Premiere Pro, DaVinci Resolve',
      duration: '0:45',
      video_filename: 'analog-vhs.mp4',
      thumbnail_filename: 'thumb-analog.svg',
      before_video_filename: null,
      views: null,
      likes: null,
      is_featured: 1,
      is_showreel: 0,
      display_order: 8,
      accent: '#10b981'
    }
  ];

  for (const p of demoProjects) {
    createSampleMp4(p.video_filename);
    if (p.before_video_filename) {
      createSampleMp4(p.before_video_filename);
    }
    createSampleThumb(p.thumbnail_filename, p.title, p.category, p.aspect_ratio, p.accent);
    db.createProject(p);
  }

  db.updatePublicSettings({
    email: 'contact@zeeshanedits.com',
    whatsapp: '+1234567890',
    instagram: 'https://instagram.com',
    linkedin: 'https://linkedin.com'
  });

  console.log(`Seeded ${demoProjects.length} projects across all categories.`);
}

seed().catch(console.error);
