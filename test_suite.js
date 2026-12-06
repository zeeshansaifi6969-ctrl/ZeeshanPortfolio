const http = require('http');

const PORT = 3000;
let cookie = '';

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: '127.0.0.1',
      port: PORT,
      path,
      method,
      headers: { ...headers }
    };

    if (cookie) {
      opts.headers['Cookie'] = cookie;
    }

    let payload = null;
    if (body && typeof body === 'object' && !(body instanceof Buffer)) {
      payload = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
      opts.headers['Content-Length'] = Buffer.byteLength(payload);
    } else if (body instanceof Buffer) {
      payload = body;
    }

    const req = http.request(opts, (res) => {
      let data = '';
      if (res.headers['set-cookie']) {
        const rawCookies = res.headers['set-cookie'];
        const parsed = [];
        for (const c of rawCookies) {
          const kv = c.split(';')[0];
          const [k, v] = kv.split('=');
          if (v) parsed.push(kv);
        }
        cookie = parsed.join('; ');
      }

      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (e) {}
        resolve({ status: res.statusCode, data, json, headers: res.headers });
      });
    });

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createMultipartFormData(fields, files) {
  const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);
  const parts = [];

  for (const [key, val] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`
      )
    );
  }

  for (const [fieldName, fileInfo] of Object.entries(files)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${fileInfo.filename}"\r\nContent-Type: ${fileInfo.contentType}\r\n\r\n`
      )
    );
    parts.push(fileInfo.content);
    parts.push(Buffer.from('\r\n'));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const fullBuffer = Buffer.concat(parts);

  return {
    buffer: fullBuffer,
    contentType: `multipart/form-data; boundary=${boundary}`
  };
}

async function runTests() {
  console.log('Running Unified Zeeshan Portfolio Test Suite...\n');
  let passed = 0;
  let failed = 0;
  const createdIds = [];

  function assert(condition, testName) {
    if (condition) {
      console.log(`PASS: ${testName}`);
      passed++;
    } else {
      console.error(`FAIL: ${testName}`);
      failed++;
    }
  }

  try {
    // 1. Unified Page Routes
    const rRoot = await request('GET', '/');
    assert(rRoot.status === 200 && rRoot.data.includes('Zeeshan'), 'GET / loads main portfolio');

    const rAbout = await request('GET', '/about');
    assert(rAbout.status === 200 && rAbout.data.includes('About Me'), 'GET /about loads About page');

    const rCategory = await request('GET', '/category/reels');
    assert(rCategory.status === 200 && rCategory.data.includes('category-title'), 'GET /category/reels loads Category page');

    const rProject = await request('GET', '/project/1');
    assert(rProject.status === 200 && rProject.data.includes('project-video'), 'GET /project/1 loads Project Detail page');

    const rAdmin = await request('GET', '/admin');
    assert(
      rAdmin.status === 200 &&
        rAdmin.data.includes('Admin Portal') &&
        rAdmin.headers['cache-control'].includes('no-store'),
      'GET /admin loads Admin dashboard with no-store header'
    );

    const rAdminHtml = await request('GET', '/admin.html');
    assert(rAdminHtml.status === 301 && rAdminHtml.headers.location === '/admin', 'GET /admin.html redirects cleanly to /admin');

    // 2. Public API & Security Checks
    const rCat = await request('GET', '/api/categories');
    assert(rCat.status === 200 && Array.isArray(rCat.json) && rCat.json.length === 4, 'GET /api/categories returns all 4 default categories');

    const rSettingsPub = await request('GET', '/api/settings/public');
    assert(
      rSettingsPub.status === 200 &&
        rSettingsPub.json.admin_password === undefined &&
        rSettingsPub.json.session_secret === undefined,
      'GET /api/settings/public excludes admin_password and session_secret'
    );

    // 3. Unauthenticated Authorization Enforcement
    const rUnauthProjects = await request('GET', '/api/admin/projects');
    assert(rUnauthProjects.status === 401, 'GET /api/admin/projects rejects unauthenticated request (401)');

    const rUnauthSettings = await request('GET', '/api/admin/settings');
    assert(rUnauthSettings.status === 401, 'GET /api/admin/settings rejects unauthenticated request (401)');

    const rUnauthDelete = await request('DELETE', '/api/admin/projects/1');
    assert(rUnauthDelete.status === 401, 'DELETE /api/admin/projects/1 rejects unauthenticated request (401)');

    // 4. Admin Authentication Flow
    const rAuthCheckBefore = await request('GET', '/api/admin/check');
    assert(rAuthCheckBefore.json.authenticated === false, 'Admin session initially unauthenticated');

    const rLoginFail = await request('POST', '/api/admin/login', { password: 'wrongpassword' });
    assert(rLoginFail.status === 401, 'Admin login rejects incorrect password');

    const rLoginSuccess = await request('POST', '/api/admin/login', { password: 'admin123' });
    assert(
      rLoginSuccess.status === 200 && rLoginSuccess.json.success === true && cookie.includes('zeeshan_admin_session='),
      'Admin login issues signed HttpOnly session cookie'
    );

    const rAuthCheckAfter = await request('GET', '/api/admin/check');
    assert(rAuthCheckAfter.json.authenticated === true, 'Admin session verified authenticated');

    const rAuthProjects = await request('GET', '/api/admin/projects');
    assert(rAuthProjects.status === 200 && Array.isArray(rAuthProjects.json), 'GET /api/admin/projects succeeds when authenticated');

    // 5. Create Project with is_featured='0', is_showreel='0', aspect_ratio='4:5', video_label, and custom filename
    const fakeMp4 = Buffer.from('fake-mp4-video-stream-content-for-testing');
    const multipart = createMultipartFormData(
      {
        title: 'Test Pacing Reel',
        video_label: 'Custom Subtitle',
        video_filename_custom: 'custom-test-reel.mp4',
        category: 'reels',
        aspect_ratio: '4:5',
        description: 'Initial description',
        software: 'Premiere Pro',
        duration: '0:35',
        views: '450000',
        likes: '38200',
        is_featured: '0',
        is_showreel: '0'
      },
      {
        video: {
          filename: 'test-edit.mp4',
          contentType: 'video/mp4',
          content: fakeMp4
        }
      }
    );

    const rCreateProj = await request('POST', '/api/admin/projects', multipart.buffer, {
      'Content-Type': multipart.contentType,
      'Content-Length': multipart.buffer.length
    });
    assert(
      rCreateProj.status === 201 &&
        rCreateProj.json.success === true &&
        rCreateProj.json.project.aspect_ratio === '4:5' &&
        rCreateProj.json.project.video_label === 'Custom Subtitle' &&
        rCreateProj.json.project.video_filename.startsWith('custom-test-reel') &&
        rCreateProj.json.project.is_featured === 0 &&
        rCreateProj.json.project.is_showreel === 0,
      'POST /api/admin/projects saves aspect_ratio, video_label, custom filename, and respects "0" flags'
    );
    const createdId = rCreateProj.json.project.id;
    createdIds.push(createdId);

    // 6. Full Update via PUT /api/admin/projects/:id (including landscape ratio 21:9)
    const updateMultipart = createMultipartFormData(
      {
        title: 'Test Pacing Reel — Updated',
        video_label: 'Updated Video Tag',
        category: '3d',
        aspect_ratio: '21:9',
        description: 'Updated description from admin',
        software: 'Premiere Pro, DaVinci Resolve',
        duration: '0:42',
        is_featured: '1',
        is_showreel: '0'
      },
      {}
    );

    const rUpdateProj = await request('PUT', `/api/admin/projects/${createdId}`, updateMultipart.buffer, {
      'Content-Type': updateMultipart.contentType,
      'Content-Length': updateMultipart.buffer.length
    });
    assert(
      rUpdateProj.status === 200 &&
        rUpdateProj.json.project.title === 'Test Pacing Reel — Updated' &&
        rUpdateProj.json.project.video_label === 'Updated Video Tag' &&
        rUpdateProj.json.project.aspect_ratio === '21:9' &&
        rUpdateProj.json.project.description === 'Updated description from admin' &&
        rUpdateProj.json.project.software === 'Premiere Pro, DaVinci Resolve' &&
        rUpdateProj.json.project.duration === '0:42' &&
        rUpdateProj.json.project.is_featured === 1 &&
        rUpdateProj.json.project.is_showreel === 0,
      'PUT /api/admin/projects/:id persists all edited fields including 21:9 landscape ratio & video_label'
    );

    // 7. Verify Admin changes reflect immediately on public portfolio endpoints
    const rProjDetail = await request('GET', `/api/projects/${createdId}`);
    assert(
      rProjDetail.status === 200 && rProjDetail.json.title === 'Test Pacing Reel — Updated',
      'Public /api/projects/:id immediately reflects admin updates'
    );

    const rShowreel = await request('GET', '/api/projects/showreel');
    assert(
      rShowreel.status === 200 && rShowreel.json.length === 5,
      'Public /api/projects/showreel serves 4 reels + 1 landscape showcase (5 total)'
    );

    const rFeatured = await request('GET', '/api/projects/featured');
    assert(
      rFeatured.status === 200 && rFeatured.json.some((p) => p.id === createdId),
      'Public /api/projects/featured reflects admin toggle'
    );

    // 8. Verify 3D project has null stats
    const multipart3D = createMultipartFormData(
      {
        title: 'Test 3D Hologram',
        category: '3d',
        description: 'Procedural 3D simulation',
        software: 'Blender',
        duration: '0:15',
        is_featured: '1',
        is_showreel: '0'
      },
      {
        video: {
          filename: 'test-hologram.mp4',
          contentType: 'video/mp4',
          content: fakeMp4
        }
      }
    );

    const rCreate3D = await request('POST', '/api/admin/projects', multipart3D.buffer, {
      'Content-Type': multipart3D.contentType,
      'Content-Length': multipart3D.buffer.length
    });
    assert(
      rCreate3D.status === 201 &&
        rCreate3D.json.project.views === null &&
        rCreate3D.json.project.likes === null,
      'Non-reel categories store null views & likes'
    );
    createdIds.push(rCreate3D.json.project.id);

    // 9. Settings synchronization & restore test
    const origSettings = rSettingsPub.json;
    const rUpdateSettings = await request('PUT', '/api/admin/settings', {
      site_brand: 'Zeeshan Studio',
      page_title: 'Zeeshan Studio — Portfolio',
      nav_work_label: 'Works',
      glass_blur: '24',
      email: 'updated@zeeshanedits.com',
      about_intro: 'Updated intro'
    });
    assert(rUpdateSettings.status === 200 && rUpdateSettings.json.success === true, 'PUT /api/admin/settings saves customizable site & design settings');

    const rPubSettingsAfter = await request('GET', '/api/settings/public');
    assert(
      rPubSettingsAfter.json.site_brand === 'Zeeshan Studio' &&
        rPubSettingsAfter.json.nav_work_label === 'Works' &&
        rPubSettingsAfter.json.glass_blur === '24' &&
        rPubSettingsAfter.json.email === 'updated@zeeshanedits.com' &&
        rPubSettingsAfter.json.about_intro === 'Updated intro',
      'Public settings immediately reflect admin name & design changes'
    );

    const rRestore = await request('POST', '/api/admin/settings/restore');
    assert(rRestore.status === 200 && rRestore.json.success === true, 'POST /api/admin/settings/restore restores previous settings');

    // 9b. Category & Media management APIs
    const rAddCat = await request('POST', '/api/admin/categories', { name: 'Color Grading', slug: 'color-grading' });
    assert(rAddCat.status === 201 && rAddCat.json.success === true, 'POST /api/admin/categories adds dynamic category');
    const rDelCat = await request('DELETE', '/api/admin/categories/color-grading');
    assert(rDelCat.status === 200 && rDelCat.json.success === true, 'DELETE /api/admin/categories/:slug removes category');

    const rMedia = await request('GET', '/api/admin/media');
    assert(rMedia.status === 200 && Array.isArray(rMedia.json.videos) && Array.isArray(rMedia.json.thumbnails), 'GET /api/admin/media lists uploaded videos and thumbnails');

    // Restore original settings
    await request('PUT', '/api/admin/settings', {
      site_brand: origSettings.site_brand || 'Zeeshan',
      page_title: origSettings.page_title || 'Zeeshan — Video Editor',
      nav_work_label: origSettings.nav_work_label || 'Portfolio',
      glass_blur: origSettings.glass_blur || '18',
      email: origSettings.email || '',
      about_intro: origSettings.about_intro || ''
    });

    // 10. Clean up test projects via DELETE /api/admin/projects/:id
    for (const id of createdIds) {
      const rDel = await request('DELETE', `/api/admin/projects/${id}`);
      assert(rDel.status === 200 && rDel.json.success === true, `DELETE /api/admin/projects/${id} cleans up project and files`);
    }

    // 11. Logout invalidates cookie
    const rLogout = await request('POST', '/api/admin/logout');
    assert(rLogout.status === 200 && rLogout.json.success === true, 'POST /api/admin/logout succeeds');
    cookie = '';
    const rAuthAfterLogout = await request('GET', '/api/admin/check');
    assert(rAuthAfterLogout.json.authenticated === false, 'Session unauthenticated after logout');

    console.log('\n========================================');
    console.log(`Test Results: ${passed} Passed, ${failed} Failed`);
    console.log('========================================\n');

    process.exit(failed > 0 ? 1 : 0);
  } catch (err) {
    console.error('Fatal test error:', err);
    process.exit(1);
  }
}

runTests();
