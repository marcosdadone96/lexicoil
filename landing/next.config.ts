import fs from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

// Same switch as the app and the server: js/config/aiMode.js.
const aiMode = fs.readFileSync(path.join(process.cwd(), '../js/config/aiMode.js'), 'utf8');
const aiLive = /const AI_LIVE = true;/.test(aiMode);

const nextConfig: NextConfig = {
  output: 'export',
  env: { NEXT_PUBLIC_AI_LIVE: aiLive ? '1' : '0' },
  images: { unoptimized: true },
  trailingSlash: false,
};

export default nextConfig;
