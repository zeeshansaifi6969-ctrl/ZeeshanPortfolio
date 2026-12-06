const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const isVercel = !!process.env.VERCEL;

app.set('trust proxy', 1);

const AUTH_COOKIE_NAME = 'zeeshan_admin_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// ---------------------------------------------------------------------------
// Directories Setup (Unified local & serverless /tmp handling)
// ---------------------------------------------------------------------------
const baseUploadsDir = isVercel ? '/tmp/uploads' : path.join(__dirname, 'uploads');
const videosDir = path.join(baseUploadsDir, 'videos');
const thumbnailsDir = path.join(baseUploadsDir, 'thumbnails');

try {
  fs.mkdirSync(videosDir, { recursive: true });
  fs.mkdirSync(thumbnailsDir, { recursive: true });
  if (!isVercel) {
    fs.mkdirSync(path.join(__dirname, 'public'), { recursive: true });
  }
} catch (e) {}

if (isVercel) {
  const origUploads = path.join(__dirname, 'uploads');
  if (fs.existsSync(origUploads)) {
    try {
      fs.cpSync(origUploads, baseUploadsDir, { recursive: true });
    } catch (e) {}
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function parseBoolFlag(val) {
  if (val === true || val === 1) return 1;
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 'on' ? 1 : 0;
  }
  return 0;
}

function parseOptionalInt(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = parseInt(val, 10);
  return Number.isNaN(num) || num < 0 ? null : num;
}

function safeUnlink(dir, filename) {
  if (!filename) return;
  const safeName = path.basename(filename);
  const fullPath = path.join(dir, safeName);
  if (fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch (e) {}
  }
}

// ---------------------------------------------------------------------------
// Signed Stateless Auth Tokens (Works locally, across restarts, & serverless)
// ---------------------------------------------------------------------------
function getSessionSecret() {
  return process.env.SESSION_SECRET || db.getSetting('session_secret') || 'fallback-dev-secret';
}

function signAuthToken() {
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({ role: 'admin', iat: now, exp: now + SESSION_TTL_MS })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [payloadB64, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('hex');

  const bufA = Buffer.from(providedSig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (payload.role !== 'admin') return false;
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) return false;
    return true;
  } catch (e) {
    return false;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function isRequestHttps(req) {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

function setAuthCookie(req, res) {
  const token = signAuthToken();
  const attrs = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (isRequestHttps(req)) {
    attrs.push('Secure');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearAuthCookie(req, res) {
  const attrs = [
    `${AUTH_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isRequestHttps(req)) {
    attrs.push('Secure');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifyAuthToken(cookies[AUTH_COOKIE_NAME]);
}

function requireAuth(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  if (isAuthenticated(req)) {
    req.admin = true;
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized. Please sign in.' });
}

// Simple in-memory login rate limiter (per IP)
const loginAttempts = new Map();
const MAX_LOGIN_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedLogins(ip) {
  loginAttempts.delete(ip);
}

// ---------------------------------------------------------------------------
// Multer Configuration (500MB Max)
// ---------------------------------------------------------------------------
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (file.fieldname === 'thumbnail') {
      cb(null, thumbnailsDir);
    } else {
      cb(null, videosDir);
    }
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext =
      path.extname(file.originalname).toLowerCase() ||
      (file.fieldname === 'thumbnail' ? '.jpg' : '.mp4');
    cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 } // 500 MB
});

const cpUpload = upload.fields([
  { name: 'video', maxCount: 1 },
  { name: 'thumbnail', maxCount: 1 },
  { name: 'before_video', maxCount: 1 }
]);

// ---------------------------------------------------------------------------
// Thumbnail Generation Helper
// ---------------------------------------------------------------------------
const RATIO_DIMENSIONS = {
  '9:16': { width: 720, height: 1280 },
  '4:5': { width: 900, height: 1125 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1280, height: 720 },
  '21:9': { width: 1680, height: 720 },
  '4:3': { width: 1200, height: 900 }
};

function sanitizeVideoBaseName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\.mp4$/i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function renameUploadedVideoIfRequested(currentFilename, customVideoName) {
  const base = sanitizeVideoBaseName(customVideoName);
  if (!base || !currentFilename) return currentFilename;
  const ext = path.extname(currentFilename) || '.mp4';
  const currentBase = path.basename(currentFilename, ext);
  if (currentBase === base) return currentFilename;

  let targetFilename = `${base}${ext}`;
  if (fs.existsSync(path.join(videosDir, targetFilename))) {
    targetFilename = `${base}-${Date.now()}${ext}`;
  }
  const srcPath = path.join(videosDir, path.basename(currentFilename));
  const destPath = path.join(videosDir, targetFilename);
  if (fs.existsSync(srcPath)) {
    fs.renameSync(srcPath, destPath);
    return targetFilename;
  }
  return currentFilename;
}

function generateFallbackThumbnail(title, category, aspectRatio) {
  const filename = `thumb-auto-${Date.now()}-${Math.round(Math.random() * 1e6)}.svg`;
  const filepath = path.join(thumbnailsDir, filename);

  const cleanTitle = (title || 'Project').replace(/[<>&"]/g, '');
  const cleanCat = (category || 'Video').toUpperCase();
  const dims = RATIO_DIMENSIONS[aspectRatio] || RATIO_DIMENSIONS['16:9'];
  const cx = dims.width / 2;
  const cy = Math.round(dims.height * 0.44);
  const labelY = cy + 100;
  const titleY = labelY + 46;
  const titleSize = dims.width < 900 ? 28 : 36;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.width}" height="${dims.height}" viewBox="0 0 ${dims.width} ${dims.height}">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#141416"/>
        <stop offset="50%" stop-color="#1a1a1f"/>
        <stop offset="100%" stop-color="#0c0c0d"/>
      </linearGradient>
      <linearGradient id="glow" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.1"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0.0"/>
      </linearGradient>
    </defs>
    <rect width="${dims.width}" height="${dims.height}" fill="url(#bg)"/>
    <rect width="${dims.width}" height="${dims.height}" fill="url(#glow)"/>
    <circle cx="${cx}" cy="${cy}" r="56" fill="#242429" stroke="#38383e" stroke-width="2"/>
    <polygon points="${cx - 10},${cy - 20} ${cx + 22},${cy} ${cx - 10},${cy + 20}" fill="#f3f3f2"/>
    <text x="${cx}" y="${labelY}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="18" font-weight="600" fill="#8e8e93" letter-spacing="4" text-anchor="middle">${cleanCat}</text>
    <text x="${cx}" y="${titleY}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${titleSize}" font-weight="700" fill="#f3f3f2" text-anchor="middle">${cleanTitle}</text>
  </svg>`;

  fs.writeFileSync(filepath, svg, 'utf8');
  return filename;
}

function autoGenerateThumbnail(videoFilename, title, category, aspectRatio, callback) {
  const videoPath = path.join(videosDir, videoFilename);
  const outFilename = `thumb-${Date.now()}-${Math.round(Math.random() * 1e6)}.jpg`;
  const outPath = path.join(thumbnailsDir, outFilename);

  execFile(
    'ffmpeg',
    ['-ss', '00:00:01', '-i', videoPath, '-vframes', '1', '-q:v', '2', outPath],
    (err) => {
      if (!err && fs.existsSync(outPath)) {
        return callback(null, outFilename);
      }
      try {
        const svgFile = generateFallbackThumbnail(title, category, aspectRatio);
        return callback(null, svgFile);
      } catch (genErr) {
        return callback(genErr, null);
      }
    }
  );
}

// ---------------------------------------------------------------------------
// Global Middleware
// ---------------------------------------------------------------------------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Ensure unified database is initialized before handling any request
app.use(async (req, res, next) => {
  try {
    await db.init();
    next();
  } catch (err) {
    console.error('Database initialization error:', err);
    res.status(500).json({ error: 'Internal database error' });
  }
});

// Prevent caching on all API responses so admin updates reflect immediately
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  next();
});

// Canonical /admin route (prevent bypassing /admin via /admin.html)
app.get('/admin.html', (req, res) => {
  res.redirect(301, '/admin');
});

// Serve static frontend assets and shared uploads
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(baseUploadsDir));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ---------------------------------------------------------------------------
// PUBLIC API ROUTES (Reads from shared unified DB)
// ---------------------------------------------------------------------------
app.get('/api/categories', (req, res) => {
  res.json(db.getCategories());
});

app.get('/api/settings/public', (req, res) => {
  res.json(db.getPublicSettings());
});

app.get('/api/projects/featured', (req, res) => {
  res.json(db.getProjects({ featured: true }));
});

app.get('/api/projects/showreel', (req, res) => {
  res.json(db.getProjects({ showreel: true, limit: 6 }));
});

app.get('/api/projects', (req, res) => {
  const { category } = req.query;
  res.json(db.getProjects({ category: category || null }));
});

app.get('/api/projects/:id', (req, res) => {
  const project = db.getProjectById(req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'Project not found' });
  }
  res.json(project);
});

// ---------------------------------------------------------------------------
// ADMIN AUTHENTICATION ROUTES
// ---------------------------------------------------------------------------
app.post('/api/admin/login', (req, res) => {
  const ip = req.ip || 'unknown';
  const rate = checkLoginRateLimit(ip);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Too many login attempts. Try again in ${rate.retryAfterSec} seconds.`
    });
  }

  const { password } = req.body || {};
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Password is required' });
  }

  const hash = db.getSetting('admin_password') || '';
  if (hash && bcrypt.compareSync(password, hash)) {
    clearFailedLogins(ip);
    setAuthCookie(req, res);
    return res.json({ success: true, message: 'Authenticated successfully' });
  }

  recordFailedLogin(ip);
  return res.status(401).json({ error: 'Invalid password' });
});

app.get('/api/admin/check', (req, res) => {
  res.json({ authenticated: isAuthenticated(req) });
});

app.post('/api/admin/logout', (req, res) => {
  clearAuthCookie(req, res);
  res.json({ success: true, message: 'Logged out successfully' });
});

// ---------------------------------------------------------------------------
// PROTECTED ADMIN API ROUTES (All require valid signed session cookie)
// ---------------------------------------------------------------------------
app.get('/api/admin/projects', requireAuth, (req, res) => {
  res.json(db.getProjects());
});

app.post('/api/admin/projects', requireAuth, cpUpload, (req, res) => {
  const {
    title,
    video_label = '',
    video_filename_custom = '',
    description = '',
    category,
    aspect_ratio,
    software = '',
    duration = '',
    views,
    likes,
    is_featured,
    is_showreel
  } = req.body;

  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle || !category || !db.isValidCategory(category)) {
    return res.status(400).json({ error: 'Valid title and category are required' });
  }

  const normalizedRatio = db.normalizeAspectRatio(aspect_ratio, category);

  const files = req.files || {};
  const videoFile = files.video ? files.video[0] : null;
  const thumbFile = files.thumbnail ? files.thumbnail[0] : null;
  const beforeVideoFile = files.before_video ? files.before_video[0] : null;

  if (!videoFile) {
    return res.status(400).json({ error: 'Video file is required' });
  }

  const featuredFlag = parseBoolFlag(is_featured);
  const showreelFlag = parseBoolFlag(is_showreel);

  if (showreelFlag === 1 && db.countShowreel() >= 6) {
    safeUnlink(videosDir, videoFile.filename);
    if (thumbFile) safeUnlink(thumbnailsDir, thumbFile.filename);
    if (beforeVideoFile) safeUnlink(videosDir, beforeVideoFile.filename);
    return res.status(400).json({
      error: 'Maximum 6 projects can be selected for the homepage featured showcase'
    });
  }

  const finalVideoFilename = renameUploadedVideoIfRequested(videoFile.filename, video_filename_custom);

  const isReelCategory = category === 'reels' || category === 'podcast';
  const cleanViews = isReelCategory ? parseOptionalInt(views) : null;
  const cleanLikes = isReelCategory ? parseOptionalInt(likes) : null;

  function saveCreatedProject(thumbnailFilename) {
    const created = db.createProject({
      title: cleanTitle,
      video_label: typeof video_label === 'string' ? video_label.trim() : '',
      description: typeof description === 'string' ? description.trim() : '',
      category,
      aspect_ratio: normalizedRatio,
      software: typeof software === 'string' ? software.trim() : '',
      duration: typeof duration === 'string' ? duration.trim() : '',
      video_filename: finalVideoFilename,
      thumbnail_filename: thumbnailFilename,
      before_video_filename: beforeVideoFile ? beforeVideoFile.filename : null,
      views: cleanViews,
      likes: cleanLikes,
      is_featured: featuredFlag,
      is_showreel: showreelFlag
    });
    return res.status(201).json({ success: true, project: created });
  }

  if (thumbFile) {
    return saveCreatedProject(thumbFile.filename);
  }

  autoGenerateThumbnail(finalVideoFilename, cleanTitle, category, normalizedRatio, (err, genThumb) => {
    return saveCreatedProject(genThumb || null);
  });
});

app.put('/api/admin/projects/reorder', requireAuth, (req, res) => {
  const { orders } = req.body || {};
  if (!Array.isArray(orders)) {
    return res.status(400).json({ error: 'orders array is required' });
  }

  db.reorderProjects(orders);
  res.json({ success: true });
});

app.put('/api/admin/projects/:id', requireAuth, cpUpload, (req, res) => {
  const existing = db.getProjectById(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Project not found' });
  }

  const {
    title,
    video_label,
    video_filename_custom,
    description,
    category,
    aspect_ratio,
    software,
    duration,
    views,
    likes,
    is_featured,
    is_showreel
  } = req.body;

  const updatedCategory = category !== undefined ? category : existing.category;
  if (!db.isValidCategory(updatedCategory)) {
    return res.status(400).json({ error: 'Invalid category' });
  }

  const updatedRatio =
    aspect_ratio !== undefined
      ? db.normalizeAspectRatio(aspect_ratio, updatedCategory)
      : existing.aspect_ratio || db.getDefaultAspectRatio(updatedCategory);

  const showreelFlag =
    is_showreel !== undefined ? parseBoolFlag(is_showreel) : existing.is_showreel;
  const featuredFlag =
    is_featured !== undefined ? parseBoolFlag(is_featured) : existing.is_featured;

  const files = req.files || {};
  const videoFile = files.video ? files.video[0] : null;
  const thumbFile = files.thumbnail ? files.thumbnail[0] : null;
  const beforeVideoFile = files.before_video ? files.before_video[0] : null;

  if (showreelFlag === 1 && db.countShowreel(existing.id) >= 6) {
    if (videoFile) safeUnlink(videosDir, videoFile.filename);
    if (thumbFile) safeUnlink(thumbnailsDir, thumbFile.filename);
    if (beforeVideoFile) safeUnlink(videosDir, beforeVideoFile.filename);
    return res.status(400).json({
      error: 'Maximum 6 projects can be in the homepage featured showcase'
    });
  }

  let videoFilename = existing.video_filename;
  if (videoFile) {
    safeUnlink(videosDir, existing.video_filename);
    videoFilename = videoFile.filename;
  }
  if (video_filename_custom && String(video_filename_custom).trim()) {
    videoFilename = renameUploadedVideoIfRequested(videoFilename, video_filename_custom);
  }

  let thumbnailFilename = existing.thumbnail_filename;
  if (thumbFile) {
    safeUnlink(thumbnailsDir, existing.thumbnail_filename);
    thumbnailFilename = thumbFile.filename;
  }

  let beforeVideoFilename = existing.before_video_filename;
  if (beforeVideoFile) {
    safeUnlink(videosDir, existing.before_video_filename);
    beforeVideoFilename = beforeVideoFile.filename;
  }

  const isReelCategory = updatedCategory === 'reels' || updatedCategory === 'podcast';
  let cleanViews = null;
  let cleanLikes = null;
  if (isReelCategory) {
    cleanViews = views !== undefined ? parseOptionalInt(views) : existing.views;
    cleanLikes = likes !== undefined ? parseOptionalInt(likes) : existing.likes;
  }

  const updated = db.updateProject(existing.id, {
    title: title !== undefined ? String(title).trim() : existing.title,
    video_label: video_label !== undefined ? String(video_label).trim() : existing.video_label,
    description: description !== undefined ? String(description).trim() : existing.description,
    category: updatedCategory,
    aspect_ratio: updatedRatio,
    software: software !== undefined ? String(software).trim() : existing.software,
    duration: duration !== undefined ? String(duration).trim() : existing.duration,
    video_filename: videoFilename,
    thumbnail_filename: thumbnailFilename,
    before_video_filename: beforeVideoFilename,
    views: cleanViews,
    likes: cleanLikes,
    is_featured: featuredFlag,
    is_showreel: showreelFlag
  });

  res.json({ success: true, project: updated });
});

app.delete('/api/admin/projects/:id', requireAuth, (req, res) => {
  const removed = db.deleteProject(req.params.id);
  if (!removed) {
    return res.status(404).json({ error: 'Project not found' });
  }

  safeUnlink(videosDir, removed.video_filename);
  safeUnlink(thumbnailsDir, removed.thumbnail_filename);
  safeUnlink(videosDir, removed.before_video_filename);

  res.json({ success: true, message: 'Project and local media files removed' });
});

app.put('/api/admin/projects/:id/featured', requireAuth, (req, res) => {
  const existing = db.getProjectById(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Project not found' });
  }
  const flag = parseBoolFlag(req.body && req.body.is_featured);
  db.updateProject(existing.id, { is_featured: flag });
  res.json({ success: true, is_featured: flag });
});

app.put('/api/admin/projects/:id/showreel', requireAuth, (req, res) => {
  const existing = db.getProjectById(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Project not found' });
  }

  const flag = parseBoolFlag(req.body && req.body.is_showreel);
  if (flag === 1 && db.countShowreel(existing.id) >= 6) {
    return res.status(400).json({
      error: 'Maximum 6 projects can be in the homepage featured showcase'
    });
  }

  db.updateProject(existing.id, { is_showreel: flag });
  res.json({ success: true, is_showreel: flag });
});

// ---------------------------------------------------------------------------
// ADMIN CATEGORY MANAGEMENT
// ---------------------------------------------------------------------------
app.post('/api/admin/categories', requireAuth, (req, res) => {
  const { name, slug, description = '' } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Category name is required' });
  }
  const result = db.addCategory({ name, slug, description });
  if (!result) {
    return res.status(400).json({ error: 'Invalid category name or slug' });
  }
  if (result.error) {
    return res.status(400).json({ error: result.error });
  }
  res.status(201).json({ success: true, category: result });
});

app.put('/api/admin/categories/:slug', requireAuth, (req, res) => {
  const { name, description } = req.body || {};
  const updated = db.updateCategory(req.params.slug, { name, description });
  if (!updated) {
    return res.status(404).json({ error: 'Category not found' });
  }
  res.json({ success: true, category: updated });
});

app.delete('/api/admin/categories/:slug', requireAuth, (req, res) => {
  const ok = db.deleteCategory(req.params.slug);
  if (!ok) {
    return res.status(404).json({ error: 'Category not found' });
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// ADMIN MEDIA LIBRARY MANAGEMENT
// ---------------------------------------------------------------------------
app.get('/api/admin/media', requireAuth, (req, res) => {
  const projects = db.getProjects();
  const usedVideos = new Map();
  const usedThumbs = new Map();

  for (const p of projects) {
    if (p.video_filename) usedVideos.set(p.video_filename, p.title);
    if (p.before_video_filename) usedVideos.set(p.before_video_filename, `${p.title} (Before)`);
    if (p.thumbnail_filename) usedThumbs.set(p.thumbnail_filename, p.title);
  }

  const readDirFiles = (dir, type, usedMap) => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map((filename) => {
      const fullPath = path.join(dir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        type,
        url: `/uploads/${type === 'video' ? 'videos' : 'thumbnails'}/${filename}`,
        size: stat.size,
        usedBy: usedMap.get(filename) || null
      };
    });
  };

  const videos = readDirFiles(videosDir, 'video', usedVideos);
  const thumbnails = readDirFiles(thumbnailsDir, 'thumbnail', usedThumbs);

  res.json({ videos, thumbnails });
});

app.delete('/api/admin/media/:type/:filename', requireAuth, (req, res) => {
  const { type, filename } = req.params;
  if (type !== 'video' && type !== 'thumbnail') {
    return res.status(400).json({ error: 'Invalid media type' });
  }
  const targetDir = type === 'video' ? videosDir : thumbnailsDir;
  safeUnlink(targetDir, filename);
  res.json({ success: true });
});

app.get('/api/admin/settings', requireAuth, (req, res) => {
  res.json({
    settings: db.getPublicSettings(),
    hasBackup: db.hasSettingsBackup()
  });
});

app.post('/api/admin/settings/restore', requireAuth, (req, res) => {
  const restored = db.restoreSettingsBackup();
  if (!restored) {
    return res.status(404).json({ error: 'No previous settings backup found' });
  }
  res.json({ success: true, settings: restored });
});

app.put('/api/admin/settings', requireAuth, (req, res) => {
  const body = req.body || {};

  if (body.admin_password !== undefined && body.admin_password !== '') {
    const newPwd = String(body.admin_password).trim();
    if (newPwd.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }
    db.setSetting('admin_password', bcrypt.hashSync(newPwd, 10));
  }

  db.updatePublicSettings(body);
  res.json({ success: true, message: 'Settings saved' });
});

// ---------------------------------------------------------------------------
// UNIFIED PAGE ROUTING (Single app for / and /admin)
// ---------------------------------------------------------------------------
app.get('/about', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'about.html'));
});

app.get('/category/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'category.html'));
});

app.get('/project/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'project.html'));
});

app.get('/admin*', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Fallback for unknown routes
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------------------------------------------------------------------
// STARTUP
// ---------------------------------------------------------------------------
if (!isVercel) {
  db.init()
    .then(() => {
      app.listen(PORT, () => {
        console.log('=======================================================');
        console.log('Zeeshan Video Editor Portfolio (Unified App) is Live!');
        console.log(`Public Website : http://localhost:${PORT}/`);
        console.log(`Admin Dashboard: http://localhost:${PORT}/admin`);
        console.log('=======================================================');
      });
    })
    .catch((err) => {
      console.error('Fatal startup error:', err);
      process.exit(1);
    });
} else {
  db.init().catch(console.error);
}

module.exports = app;
