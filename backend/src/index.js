import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { pool } from './db.js';
import authRouter from './routes/auth.js';
import adminRouter from './routes/admin.js';
import meRouter from './routes/me.js';
import { stripeWebhookHandler } from './routes/stripe.js';
import { attachUpgradeRouter } from './ws/upgradeRouter.js';
import { deviceUpgrade } from './ws/deviceServer.js';
import { clientUpgrade } from './ws/clientServer.js';
// Side-effect import: attaches the per-parking FSM listeners to the
// deviceRegistry event bus. Without this line the FSM never wakes up.
import './ws/parkingFsm.js';

const app = express();

app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
}));

// Stripe webhook MUST receive the raw request body so signature
// verification can recompute the HMAC. Mount this BEFORE express.json()
// so our JSON parser doesn't run on the Stripe path.
app.post('/api/stripe/webhook',
    express.raw({ type: 'application/json' }),
    stripeWebhookHandler);

app.use(express.json());
app.use(cookieParser());

app.get('/api/health', async (req, res) => {
    try {
        const r = await pool.query('SELECT 1 AS ok');
        res.json({ ok: true, db: r.rows[0].ok === 1 });
    } catch (err) {
        console.error('[health] db query failed:', err.message);
        res.status(503).json({ ok: false, error: 'db unreachable' });
    }
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/me', meRouter);

app.use((err, req, res, next) => {
    console.error('[unhandled]', err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'internal server error' });
});

const server = http.createServer(app);
attachUpgradeRouter(server, [deviceUpgrade, clientUpgrade]);

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
    console.log(`[backend] listening on http://localhost:${PORT}`);
});
