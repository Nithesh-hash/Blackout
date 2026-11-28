import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { adminHandlers } from './handlers/admin';
import { facultyHandlers } from './handlers/faculty';
import { studentHandlers } from './handlers/student';
import { AppError } from './utils/errors';

const app = express();

const allowedOrigins = (
  process.env.CORS_ORIGIN ||
  'https://blackout-exam.web.app,https://blackout-exam.firebaseapp.com,http://localhost:5173'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
        callback(null, true);
      } else {
        callback(new Error(`CORS blocked origin: ${origin}`));
      }
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));

const allHandlers: Record<string, (req: express.Request) => Promise<unknown>> = {
  ...adminHandlers,
  ...facultyHandlers,
  ...studentHandlers,
};

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'blackout-server' });
});

app.post('/api/:fnName', async (req, res) => {
  const { fnName } = req.params;
  const handler = allHandlers[fnName];
  if (!handler) {
    res.status(404).json({ error: { code: 'not-found', message: `Unknown operation: ${fnName}` } });
    return;
  }

  try {
    const result = await handler(req);
    res.json({ result });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal server error';
    console.error(`[${fnName}]`, err);
    res.status(500).json({ error: { code: 'internal', message: msg } });
  }
});

const port = Number(process.env.PORT || 8081);
app.listen(port, () => {
  console.log(`BlackOut backend listening on port ${port}`);
});
