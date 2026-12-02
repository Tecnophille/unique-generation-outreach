import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { authRequired } from '../middleware/auth.js';
import { config } from '../config.js';
import { deleteMedia, ensureUploadsDir, listMedia, recordUpload } from '../services/mediaService.js';

ensureUploadsDir();

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.gif',
  '.webp',
  '.avif',
  '.svg',
  '.heic',
  '.heif',
  '.bmp',
  '.ico',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    if (mime.startsWith('image/') || ALLOWED_IMAGE_EXTS.has(ext)) {
      return cb(null, true);
    }
    const err = new Error('Only image files are allowed (JPG, PNG, WebP, GIF, AVIF, SVG).');
    err.status = 400;
    return cb(err);
  },
});

function handleSingleUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'Image is too large (max 15 MB).' });
      }
      return res.status(400).json({ error: err.message || 'Invalid file upload' });
    }
    return res.status(err.status || 400).json({ error: err.message || 'Upload rejected' });
  });
}

const router = Router();

router.get('/uploads', authRequired, async (_req, res, next) => {
  try {
    res.json(await listMedia());
  } catch (err) {
    next(err);
  }
});

router.post('/upload', authRequired, handleSingleUpload, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    if (config.onVercel && !config.useSupabaseStorage) {
      return res.status(503).json({
        error:
          'Media uploads require Supabase Storage on Vercel. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      });
    }
    const asset = await recordUpload(req.file, req.admin.id);
    res.status(201).json(asset);
  } catch (err) {
    console.error('[upload]', err?.code || '', err?.message || err);
    if (!err.status && !err.statusCode) {
      const code = err?.code || err?.cause?.code || '';
      const safeHint = code ? `Upload failed (${code}).` : 'Upload failed on server.';
      const wrapped = new Error(safeHint);
      wrapped.status = 500;
      wrapped.expose = true;
      return next(wrapped);
    }
    next(err);
  }
});

router.delete('/uploads/:id', authRequired, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
    res.json(await deleteMedia(id));
  } catch (err) {
    next(err);
  }
});

export default router;
