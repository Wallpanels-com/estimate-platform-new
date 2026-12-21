// Railway Function. The browser carries the private fragment across the redirect.
// Never receive or persist a candidate token here, or forward an arbitrary URL.
Bun.serve({
  port: Number(Bun.env.PORT || 8080),
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (!["GET", "HEAD"].includes(request.method) || !["/i", "/"].includes(pathname))
      return new Response(null, { status: 404 });
    return new Response(null, {
      status: 302,
      headers: {
        Location: "https://estimate-platform-production.up.railway.app/i",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  },
});
