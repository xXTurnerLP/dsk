// Single HTTP-server upgrade dispatcher. Each route declares a
// `match(url) -> bool` predicate and a `handle(req, socket, head)` callback.
// The first route whose match returns true claims the upgrade; if none
// claim it the socket is rejected with 404 so it doesn't dangle.
//
// We need this because http.Server fires the 'upgrade' event to *every*
// listener, with no built-in way to ask "did anyone handle it?" — multiple
// independent listeners would each try to handleUpgrade the same socket.
export function attachUpgradeRouter(httpServer, routes) {
    httpServer.on('upgrade', (req, socket, head) => {
        const url = req.url || '';
        for (const route of routes) {
            if (route.match(url)) {
                route.handle(req, socket, head);
                return;
            }
        }
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
    });
}
