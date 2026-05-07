import { readAuthCookie, verifyToken } from './jwt.js';

export function requireAuth(req, res, next) {
    const token = readAuthCookie(req);
    if (!token) {
        return res.status(401).json({ error: 'unauthenticated' });
    }
    try {
        const claims = verifyToken(token);
        req.user = { id: Number(claims.sub), role: claims.role };
        next();
    } catch {
        res.status(401).json({ error: 'invalid token' });
    }
}

export function requireAdmin(req, res, next) {
    requireAuth(req, res, () => {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'forbidden' });
        }
        next();
    });
}
