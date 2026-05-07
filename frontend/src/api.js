// Tiny fetch wrapper. Auth is via httpOnly cookie sent automatically;
// `credentials: 'include'` is harmless on same-origin (Vite proxy in dev,
// same host in prod) and required if we ever serve frontend + backend on
// different origins.
async function request(path, { method = 'GET', body } = {}) {
    const res = await fetch(path, {
        method,
        credentials: 'include',
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // 204 No Content has no body; treat as null.
    let data = null;
    if (res.status !== 204) {
        const text = await res.text();
        if (text) {
            try { data = JSON.parse(text); }
            catch { data = text; }
        }
    }

    if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        err.data = data;
        throw err;
    }
    return data;
}

export default {
    get: (path) => request(path),
    post: (path, body) => request(path, { method: 'POST', body: body ?? {} }),
    patch: (path, body) => request(path, { method: 'PATCH', body: body ?? {} }),
    delete: (path) => request(path, { method: 'DELETE' }),
};
