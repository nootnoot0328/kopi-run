import { mkdir, copyFile, cp } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
for (const file of ['index.html', 'settings.js', 'team.js', 'people.js', 'orders.js', 'run.js', 'speech.js', 'sw.js', 'manifest-v2.webmanifest']) await copyFile(file, `dist/${file}`);
await cp('assets', 'dist/assets', { recursive: true });
