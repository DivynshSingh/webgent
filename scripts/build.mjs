import { build as viteBuild } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT_DIR = process.cwd();
const args = process.argv.slice(2);
const targetArg = args.find((arg) => arg.startsWith('--target='));
const target = targetArg ? targetArg.split('=')[1] : 'chrome';
const watchMode = args.includes('--watch');

if (target !== 'chrome' && target !== 'firefox') {
  throw new Error(`Unsupported build target "${target}". Use "chrome" or "firefox".`);
}

const outDir = path.resolve(ROOT_DIR, target === 'firefox' ? 'dist-firefox' : 'dist');

/**
 * Generates a minimal valid RGBA PNG icon using Node's built-in zlib so the
 * unpacked extension renders crisp toolbar/store icons without binary blobs in git.
 */
function generatePng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j += 1) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + size * 4;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.44;
  const corner = size * 0.24;

  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter None
    for (let x = 0; x < size; x += 1) {
      const pxOffset = rowOffset + 1 + x * 4;
      const dx = Math.max(0, Math.abs(x - cx) - (radius - corner));
      const dy = Math.max(0, Math.abs(y - cy) - (radius - corner));
      const dist = Math.hypot(dx, dy);

      if (dist <= corner) {
        // Matte dark charcoal CRT tile with subtle horizontal scanlines
        const scan = y % 2 === 0 ? 4 : 0;
        const t = (x + y) / (2 * size);
        const base = Math.round(20 + t * 14 + scan);
        const r = base;
        const g = base + 1;
        const b = base + 3;

        // Draw a minimal stylized node-graph glyph inside
        const nx = (x - cx) / radius;
        const ny = (y - cy) / radius;
        const dTop = Math.hypot(nx, ny + 0.36);
        const dLeft = Math.hypot(nx + 0.36, ny - 0.32);
        const dRight = Math.hypot(nx - 0.36, ny - 0.32);
        const onNode = dTop < 0.2 || dLeft < 0.18 || dRight < 0.18;

        const onEdge1 =
          Math.abs((ny + 0.36) * -0.36 - (nx - 0) * 0.68) < 0.1 &&
          ny >= -0.36 &&
          ny <= 0.32 &&
          nx <= 0.06 &&
          nx >= -0.4;
        const onEdge2 =
          Math.abs((ny + 0.36) * 0.36 - (nx - 0) * 0.68) < 0.1 &&
          ny >= -0.36 &&
          ny <= 0.32 &&
          nx >= -0.06 &&
          nx <= 0.4;

        if (onNode || onEdge1 || onEdge2) {
          raw[pxOffset] = 224;
          raw[pxOffset + 1] = 227;
          raw[pxOffset + 2] = 232;
          raw[pxOffset + 3] = 255;
        } else {
          raw[pxOffset] = r;
          raw[pxOffset + 1] = g;
          raw[pxOffset + 2] = b;
          raw[pxOffset + 3] = 255;
        }
      } else {
        raw[pxOffset] = 0;
        raw[pxOffset + 1] = 0;
        raw[pxOffset + 2] = 0;
        raw[pxOffset + 3] = 0;
      }
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function createManifest(buildTarget) {
  const base = {
    manifest_version: 3,
    name: 'Webgent — DOM Web Agent',
    version: '0.1.0',
    description:
      'Local-first DOM traversal, manipulation, and multi-tab knowledge browser agent.',
    permissions: [
      'tabs',
      'tabGroups',
      'downloads',
      'storage',
      'unlimitedStorage',
      'scripting',
      'activeTab'
    ],
    host_permissions: ['<all_urls>'],
    icons: {
      '16': 'icons/icon-16.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png'
    },
    action: {
      default_title: 'Webgent — Toggle Agent Card',
      default_icon: {
        '16': 'icons/icon-16.png',
        '48': 'icons/icon-48.png'
      }
    },
    options_ui: {
      page: 'src/options/options.html',
      open_in_tab: true
    },
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['content.js'],
        run_at: 'document_idle'
      }
    ]
  };

  if (buildTarget === 'firefox') {
    return {
      ...base,
      background: {
        scripts: ['background.js']
      },
      browser_specific_settings: {
        gecko: {
          id: 'webgent@local.extension',
          strict_min_version: '138.0'
        }
      }
    };
  }

  return {
    ...base,
    background: {
      service_worker: 'background.js'
    }
  };
}

async function writeStaticAssets() {
  const iconsDir = path.join(outDir, 'icons');
  await fs.mkdir(iconsDir, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(iconsDir, 'icon-16.png'), generatePng(16)),
    fs.writeFile(path.join(iconsDir, 'icon-48.png'), generatePng(48)),
    fs.writeFile(path.join(iconsDir, 'icon-128.png'), generatePng(128)),
    fs.writeFile(
      path.join(outDir, 'manifest.json'),
      JSON.stringify(createManifest(target), null, 2)
    )
  ]);
}

async function runBuild() {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });

  const modeDefine = {
    'process.env.NODE_ENV': JSON.stringify(watchMode ? 'development' : 'production'),
    'process.env': '{}'
  };

  // 1. Content script: self-contained IIFE so it runs cleanly on <all_urls>
  await viteBuild({
    configFile: false,
    logLevel: 'warn',
    define: modeDefine,
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      watch: watchMode ? {} : null,
      lib: {
        entry: path.resolve(ROOT_DIR, 'src/content/index.ts'),
        name: 'WebgentContent',
        formats: ['iife'],
        fileName: () => 'content.js'
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true
        }
      }
    }
  });

  // 2. Background service worker / event script: single self-contained bundle
  await viteBuild({
    configFile: false,
    logLevel: 'warn',
    define: modeDefine,
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      watch: watchMode ? {} : null,
      lib: {
        entry: path.resolve(ROOT_DIR, 'src/background/index.ts'),
        name: 'WebgentBackground',
        formats: ['iife'],
        fileName: () => 'background.js'
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true
        }
      }
    }
  });

  // 3. Options UI page
  await viteBuild({
    configFile: false,
    logLevel: 'warn',
    base: './',
    define: modeDefine,
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      watch: watchMode ? {} : null,
      rollupOptions: {
        input: {
          options: path.resolve(ROOT_DIR, 'src/options/options.html')
        }
      }
    }
  });

  await writeStaticAssets();
  console.log(`[webgent] Built ${target} extension to ${outDir}`);
}

runBuild().catch((err) => {
  console.error('[webgent] Build failed:', err);
  process.exit(1);
});
