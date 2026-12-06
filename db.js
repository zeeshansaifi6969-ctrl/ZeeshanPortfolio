const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const isVercel = !!process.env.VERCEL;
const baseDataDir = isVercel ? '/tmp/data' : path.join(__dirname, 'data');
const projectsFile = path.join(baseDataDir, 'projects.json');
const settingsFile = path.join(baseDataDir, 'settings.json');
const settingsBackupFile = path.join(baseDataDir, 'settings.backup.json');

const PRIVATE_SETTING_KEYS = new Set(['admin_password', 'session_secret']);
const VALID_RATIOS = new Set(['9:16', '4:5', '1:1', '16:9', '21:9', '4:3']);

const DEFAULT_CATEGORIES = [
  { slug: 'vfx', name: 'VFX', description: 'Visual effects, compositing, and advanced editing projects.' },
  { slug: '3d', name: '3D Renders', description: '3D models, environments, product renders, and animations.' },
  { slug: 'animation', name: 'Animation', description: '2D and 3D animation projects.' },
  { slug: 'other', name: 'Other Projects', description: 'Additional creative work and experiments.' }
];

const DEFAULT_PUBLIC_SETTINGS = {
  site_brand: 'Zeeshan',
  site_brand_tag: '| Editor',
  page_title: 'Zeeshan — Video Editor',
  hero_badge: '4+ Years Experience • Video Editor',
  hero_name: 'Zeeshan',
  hero_title: 'Video Editor & Visual Storyteller',
  hero_intro:
    'Crafting high-retention short-form edits, visual effects, and rhythmic visual stories with precision pacing and clean sound design.',
  showreel_title: 'Featured Work',
  showreel_subtitle: 'Selected vertical 9:16 edits and signature reels',
  featured_title: 'Featured Work',
  featured_subtitle: 'Selected vertical 9:16 edits and signature reels',
  skills_title: 'Skills & Specializations',
  skills_subtitle: 'Core expertise developed across 4+ years of post-production',
  contact_title: 'Let’s Collaborate',
  contact_desc: 'Ready to elevate your visual content? Reach out via direct message or email.',
  footer_text: '© 2026 Zeeshan. All rights reserved.',
  about_badge: '4+ Years of Experience',
  about_title: 'About Me',
  about_intro:
    "I am Zeeshan, a dedicated video editor with over 4 years of experience turning raw footage into impactful, rhythmic visual stories. I focus on retention, clean motion graphics, and sound design to produce work that stands out.",
  email: '',
  whatsapp: '',
  instagram: '',
  linkedin: '',
  // Visual & Design Customisation Tokens
  default_theme: 'light',
  font_heading: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif',
  font_body: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif',
  bg_light: '#f5f5f7',
  bg_dark: '#09090b',
  accent_light: '#141416',
  accent_dark: '#f5f5f7',
  glass_blur: '18',
  glass_opacity: '0.68',
  card_radius: '16',
  grid_gap: '24',
  show_nav_about: '1',
  show_nav_contact: '1',
  show_nav_admin: '1',
  nav_work_label: 'Portfolio',
  nav_about_label: 'About',
  nav_contact_label: 'Contact',
  nav_admin_label: 'Admin',
  categories: DEFAULT_CATEGORIES
};

function getDefaultAspectRatio(category) {
  return category === 'reels' || category === 'podcast' ? '9:16' : '16:9';
}

function normalizeAspectRatio(ratio, category) {
  if (ratio && VALID_RATIOS.has(ratio)) return ratio;
  return getDefaultAspectRatio(category);
}

class PortfolioDB {
  constructor() {
    this.projects = [];
    this.settings = {};
    this.ready = false;
    this.initPromise = null;
  }

  async init() {
    if (this.ready) return this;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      fs.mkdirSync(baseDataDir, { recursive: true });

      if (isVercel) {
        const origProjects = path.join(__dirname, 'data', 'projects.json');
        const origSettings = path.join(__dirname, 'data', 'settings.json');
        if (!fs.existsSync(projectsFile) && fs.existsSync(origProjects)) {
          fs.copyFileSync(origProjects, projectsFile);
        }
        if (!fs.existsSync(settingsFile) && fs.existsSync(origSettings)) {
          fs.copyFileSync(origSettings, settingsFile);
        }
      }

      this.projects = this._readJson(projectsFile, []).map((p) => ({
        ...p,
        aspect_ratio: normalizeAspectRatio(p.aspect_ratio, p.category),
        video_label: p.video_label || ''
      }));
      this.settings = this._readJson(settingsFile, {});

      let settingsChanged = false;
      if (!this.settings.admin_password) {
        this.settings.admin_password = bcrypt.hashSync('thebatman', 10);
        settingsChanged = true;
      }
      if (!this.settings.session_secret) {
        this.settings.session_secret = crypto.randomBytes(32).toString('hex');
        settingsChanged = true;
      }
      for (const [key, defaultVal] of Object.entries(DEFAULT_PUBLIC_SETTINGS)) {
        if (this.settings[key] === undefined || (key === 'about_intro' && this.settings[key] === '')) {
          this.settings[key] = defaultVal;
          settingsChanged = true;
        }
      }
      if (!Array.isArray(this.settings.categories) || this.settings.categories.length === 0) {
        this.settings.categories = DEFAULT_CATEGORIES;
        settingsChanged = true;
      }
      if (settingsChanged) {
        this._saveSettings();
      }

      if (!fs.existsSync(projectsFile)) {
        this._saveProjects();
      }

      this.ready = true;
      return this;
    })();

    return this.initPromise;
  }

  _readJson(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      console.error(`Failed to parse ${filePath}:`, err);
      return fallback;
    }
  }

  _saveProjects() {
    fs.writeFileSync(projectsFile, JSON.stringify(this.projects, null, 2), 'utf8');
  }

  _saveSettings() {
    fs.writeFileSync(settingsFile, JSON.stringify(this.settings, null, 2), 'utf8');
  }

  // -------------------------------------------------------------------------
  // Categories
  // -------------------------------------------------------------------------

  getCategories() {
    const list = Array.isArray(this.settings.categories)
      ? this.settings.categories
      : DEFAULT_CATEGORIES;
    const counts = this.getCategoryCounts();
    return list.map((c) => ({
      slug: c.slug,
      name: c.name,
      description: c.description || '',
      count: counts[c.slug] || 0
    }));
  }

  isValidCategory(slug) {
    if (!slug) return false;
    const list = this.getCategories();
    if (list.some((c) => c.slug === slug)) return true;
    // Preserve compatibility with legacy 'reels' and 'podcast' projects
    return slug === 'reels' || slug === 'podcast';
  }

  addCategory({ slug, name, description = '' }) {
    const cleanSlug = String(slug || name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!cleanSlug || !name) return null;

    const list = Array.isArray(this.settings.categories)
      ? [...this.settings.categories]
      : [...DEFAULT_CATEGORIES];
    if (list.some((c) => c.slug === cleanSlug)) {
      return { error: 'Category already exists' };
    }
    const created = { slug: cleanSlug, name: String(name).trim(), description: String(description).trim() };
    list.push(created);
    this.settings.categories = list;
    this._saveSettings();
    return created;
  }

  updateCategory(slug, { name, description }) {
    const list = Array.isArray(this.settings.categories)
      ? [...this.settings.categories]
      : [...DEFAULT_CATEGORIES];
    const target = list.find((c) => c.slug === slug);
    if (!target) return null;
    if (name !== undefined && String(name).trim()) target.name = String(name).trim();
    if (description !== undefined) target.description = String(description).trim();
    this.settings.categories = list;
    this._saveSettings();
    return target;
  }

  deleteCategory(slug) {
    const list = Array.isArray(this.settings.categories)
      ? [...this.settings.categories]
      : [...DEFAULT_CATEGORIES];
    const next = list.filter((c) => c.slug !== slug);
    if (next.length === list.length) return false;
    this.settings.categories = next;
    this._saveSettings();
    return true;
  }

  // -------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------

  getProjects({ category = null, featured = false, showreel = false, limit = null } = {}) {
    let list = [...this.projects];

    if (featured) {
      list = list.filter((p) => Number(p.is_featured) === 1);
    }
    if (showreel) {
      list = list.filter((p) => Number(p.is_showreel) === 1);
    }
    if (category) {
      list = list.filter((p) => p.category === category);
    }

    list.sort((a, b) => {
      const ordA = a.display_order != null ? Number(a.display_order) : 999999;
      const ordB = b.display_order != null ? Number(b.display_order) : 999999;
      if (ordA !== ordB) return ordA - ordB;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });

    if (limit && limit > 0) {
      list = list.slice(0, limit);
    }

    return list;
  }

  getProjectById(id) {
    const numId = Number(id);
    if (!Number.isInteger(numId)) return null;
    return this.projects.find((p) => Number(p.id) === numId) || null;
  }

  getCategoryCounts() {
    const counts = {};
    for (const p of this.projects) {
      if (p.category) {
        counts[p.category] = (counts[p.category] || 0) + 1;
      }
    }
    return counts;
  }

  countShowreel(excludeId = null) {
    const excl = excludeId != null ? Number(excludeId) : null;
    return this.projects.filter(
      (p) => Number(p.is_showreel) === 1 && (excl === null || Number(p.id) !== excl)
    ).length;
  }

  createProject(data) {
    const maxId = this.projects.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0);
    const maxOrder = this.projects.reduce(
      (max, p) => (p.display_order != null ? Math.max(max, Number(p.display_order)) : max),
      0
    );

    const newProject = {
      id: maxId + 1,
      title: data.title,
      video_label: data.video_label || '',
      description: data.description || '',
      category: data.category,
      aspect_ratio: normalizeAspectRatio(data.aspect_ratio, data.category),
      software: data.software || '',
      duration: data.duration || '',
      video_filename: data.video_filename || null,
      thumbnail_filename: data.thumbnail_filename || null,
      before_video_filename: data.before_video_filename || null,
      views: data.views !== undefined ? data.views : null,
      likes: data.likes !== undefined ? data.likes : null,
      is_featured: data.is_featured ? 1 : 0,
      is_showreel: data.is_showreel ? 1 : 0,
      display_order: data.display_order != null ? data.display_order : maxOrder + 1,
      created_at: new Date().toISOString()
    };

    this.projects.push(newProject);
    this._saveProjects();
    return newProject;
  }

  updateProject(id, updates) {
    const proj = this.getProjectById(id);
    if (!proj) return null;

    const allowedFields = [
      'title',
      'video_label',
      'description',
      'category',
      'software',
      'duration',
      'video_filename',
      'thumbnail_filename',
      'before_video_filename',
      'views',
      'likes'
    ];

    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        proj[field] = updates[field];
      }
    }

    if (updates.aspect_ratio !== undefined) {
      proj.aspect_ratio = normalizeAspectRatio(updates.aspect_ratio, proj.category);
    } else if (!proj.aspect_ratio) {
      proj.aspect_ratio = getDefaultAspectRatio(proj.category);
    }

    if (updates.is_featured !== undefined) {
      proj.is_featured = updates.is_featured ? 1 : 0;
    }
    if (updates.is_showreel !== undefined) {
      proj.is_showreel = updates.is_showreel ? 1 : 0;
    }
    if (updates.display_order !== undefined) {
      proj.display_order = Number(updates.display_order);
    }

    this._saveProjects();
    return proj;
  }

  deleteProject(id) {
    const numId = Number(id);
    const index = this.projects.findIndex((p) => Number(p.id) === numId);
    if (index === -1) return null;
    const [removed] = this.projects.splice(index, 1);
    this._saveProjects();
    return removed;
  }

  clearAllProjects() {
    this.projects = [];
    this._saveProjects();
  }

  reorderProjects(orders) {
    const orderMap = new Map();
    for (const item of orders) {
      if (item && item.id != null && item.order != null) {
        orderMap.set(Number(item.id), Number(item.order));
      }
    }
    for (const proj of this.projects) {
      if (orderMap.has(Number(proj.id))) {
        proj.display_order = orderMap.get(Number(proj.id));
      }
    }
    this._saveProjects();
  }

  // -------------------------------------------------------------------------
  // Settings & Restore Backup
  // -------------------------------------------------------------------------

  getSetting(key) {
    return this.settings[key];
  }

  setSetting(key, value) {
    this.settings[key] = value;
    this._saveSettings();
  }

  getPublicSettings() {
    const result = {};
    for (const [key, value] of Object.entries(this.settings)) {
      if (!PRIVATE_SETTING_KEYS.has(key)) {
        result[key] = value;
      }
    }
    return result;
  }

  backupSettings() {
    try {
      const publicOnly = this.getPublicSettings();
      fs.writeFileSync(settingsBackupFile, JSON.stringify(publicOnly, null, 2), 'utf8');
    } catch (e) {}
  }

  hasSettingsBackup() {
    return fs.existsSync(settingsBackupFile);
  }

  restoreSettingsBackup() {
    if (!fs.existsSync(settingsBackupFile)) return null;
    try {
      const backup = JSON.parse(fs.readFileSync(settingsBackupFile, 'utf8'));
      for (const [key, val] of Object.entries(backup)) {
        if (!PRIVATE_SETTING_KEYS.has(key)) {
          this.settings[key] = val;
        }
      }
      this._saveSettings();
      return this.getPublicSettings();
    } catch (e) {
      return null;
    }
  }

  updatePublicSettings(updates) {
    this.backupSettings();
    for (const key of Object.keys(DEFAULT_PUBLIC_SETTINGS)) {
      if (updates[key] !== undefined && key !== 'categories') {
        this.settings[key] = String(updates[key]);
      }
    }
    if (Array.isArray(updates.categories)) {
      this.settings.categories = updates.categories;
    }
    this._saveSettings();
  }
}

const instance = new PortfolioDB();
instance.VALID_RATIOS = VALID_RATIOS;
instance.DEFAULT_CATEGORIES = DEFAULT_CATEGORIES;
instance.DEFAULT_PUBLIC_SETTINGS = DEFAULT_PUBLIC_SETTINGS;
instance.getDefaultAspectRatio = getDefaultAspectRatio;
instance.normalizeAspectRatio = normalizeAspectRatio;
module.exports = instance;
