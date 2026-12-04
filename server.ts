import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createArchiveApp } from './src/server/createApp.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const { app } = createArchiveApp();

  // Mount Vite middleware in dev or serve built assets in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Balai Pelestarian server aktif di http://localhost:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Menerima sinyal ${signal}, menutup server Balai Pelestarian dengan aman...`);
    server.close(() => process.exit(0));
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server Balai Pelestarian:', err);
  process.exit(1);
});
