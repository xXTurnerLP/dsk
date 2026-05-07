import jwt from 'jsonwebtoken';

// In production the user must set JWT_SECRET in .env. We fall back to a
// well-known default in dev so a fresh checkout boots without ceremony, but
// shout loudly so it doesn't ship to the VPS by accident.
const RAW_SECRET = process.env.JWT_SECRET;
if (!RAW_SECRET) {
    console.warn('[auth] JWT_SECRET not set; using insecure development default');
}
const SECRET = RAW_SECRET || 'dev-only-insecure-change-me';

const COOKIE_NAME = 'auth_token';
const TTL_DAYS = 7;
const TTL_MS = TTL_DAYS * 24 * 60 * 60 * 1000;

export function signToken({ userId, role }) {
    return jwt.sign(
        { sub: String(userId), role },
        SECRET,
        { expiresIn: `${TTL_DAYS}d` }
    );
}

export function verifyToken(token) {
    return jwt.verify(token, SECRET);
}

export function setAuthCookie(res, token) {
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: TTL_MS,
        path: '/',
    });
}

export function clearAuthCookie(res) {
    res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function readAuthCookie(req) {
    return req.cookies?.[COOKIE_NAME];
}
